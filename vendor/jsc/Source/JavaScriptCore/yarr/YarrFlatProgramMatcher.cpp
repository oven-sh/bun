/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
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
#include "YarrFlatProgram.h"

#include "Options.h"
#include "SuperSampler.h"
#include "YarrCanonicalize.h"
#include <algorithm>
#include <bit>
#include <limits>
#include <wtf/ASCIICType.h>
#include <wtf/Atomics.h>
#include <wtf/DataLog.h>
#include <wtf/SIMDHelpers.h>
#include <wtf/StdLibExtras.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/text/StringCommon.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace Yarr {

#define FLAT_OP_CASE_LABEL(name) case FlatOp::Kind::name:

namespace {

// Next: continue at op + 1. Jumped: op is already the next op to run.
enum class Step : uint8_t { Next, Jumped, Failed, Matched, NoMatch, HitLimit, NeedsFrames, AtEnclosure };

template<typename CharType>
static ALWAYS_INLINE bool textMatches(const CharType* input, const Latin1Character* expected, unsigned count, unsigned available)
{
    if constexpr (sizeof(CharType) == 1) {
        constexpr unsigned wordSize = sizeof(uint64_t);
        if (count <= wordSize) {
            unsigned unused = (wordSize - count) * 8;
            if (available >= wordSize) [[likely]]
                return !((WTF::unalignedLoad<uint64_t>(input) ^ WTF::unalignedLoad<uint64_t>(expected)) << unused);
            // The end of the subject is near: its first and its last four, or two, which may overlap.
            auto sameAtBothEnds = [&]<typename Part>(Part) {
                return WTF::unalignedLoad<Part>(input) == WTF::unalignedLoad<Part>(expected) && WTF::unalignedLoad<Part>(input + count - sizeof(Part)) == WTF::unalignedLoad<Part>(expected + count - sizeof(Part));
            };
            if (count >= sizeof(uint32_t))
                return sameAtBothEnds(uint32_t { });
            if (count >= sizeof(uint16_t))
                return sameAtBothEnds(uint16_t { });
        } else {
            unsigned i = 0;
            for (; i + wordSize < count; i += wordSize) {
                if (WTF::unalignedLoad<uint64_t>(input + i) != WTF::unalignedLoad<uint64_t>(expected + i))
                    return false;
            }
            return WTF::unalignedLoad<uint64_t>(input + count - wordSize) == WTF::unalignedLoad<uint64_t>(expected + count - wordSize);
        }
    }
    for (unsigned i = 0; i < count; ++i) {
        if (input[i] != expected[i])
            return false;
    }
    return true;
}

template<typename CharType>
static ALWAYS_INLINE bool casedTextMatches(const CharType* input, const Latin1Character* expected, unsigned count, unsigned available)
{
    const Latin1Character* mask = expected + count;
    if constexpr (sizeof(CharType) == 1) {
        constexpr unsigned wordSize = sizeof(uint64_t);
        auto differs = [&](unsigned at) {
            return (WTF::unalignedLoad<uint64_t>(input + at) | WTF::unalignedLoad<uint64_t>(mask + at)) ^ WTF::unalignedLoad<uint64_t>(expected + at);
        };
        if (count <= wordSize) {
            unsigned unused = (wordSize - count) * 8;
            if (available >= wordSize) [[likely]]
                return !(differs(0) << unused);
            auto sameAtBothEnds = [&]<typename Part>(Part) {
                auto same = [&](unsigned at) {
                    return static_cast<Part>(WTF::unalignedLoad<Part>(input + at) | WTF::unalignedLoad<Part>(mask + at)) == WTF::unalignedLoad<Part>(expected + at);
                };
                return same(0) && same(count - sizeof(Part));
            };
            if (count >= sizeof(uint32_t))
                return sameAtBothEnds(uint32_t { });
            if (count >= sizeof(uint16_t))
                return sameAtBothEnds(uint16_t { });
        } else {
            for (unsigned i = 0; i + wordSize < count; i += wordSize) {
                if (differs(i))
                    return false;
            }
            return !differs(count - wordSize);
        }
    }
    for (unsigned i = 0; i < count; ++i) {
        if ((input[i] | mask[i]) != expected[i])
            return false;
    }
    return true;
}

// Separate from Machine so that a Machine's address never escapes and the compiler can keep its members in registers.
struct FrameStorage {
    WTF_MAKE_NONCOPYABLE(FrameStorage);
    static constexpr unsigned inlineFrames = 128;

    FrameStorage() = default;

    NEVER_INLINE bool grow(size_t used, size_t needed)
    {
        auto frames = this->frames();
        size_t newCapacity = frames.size() * 2;
        while (newCapacity - used < needed)
            newCapacity *= 2;
        Vector<FlatFrame> larger;
        if (newCapacity * sizeof(FlatFrame) > Options::maxRegExpStackSize() || !larger.tryGrow(newCapacity))
            return false;
        memcpySpan(larger.mutableSpan().first(used), frames.first(used));
        overflow = WTF::move(larger);
        return true;
    }

    std::span<FlatFrame> frames() { return overflow.isEmpty() ? std::span<FlatFrame> { inlineStorage } : overflow.mutableSpan(); }

    FlatFrame inlineStorage[inlineFrames];
    Vector<FlatFrame> overflow;
};

template<typename CharType>
static ALWAYS_INLINE bool isInFirstSet(const FirstSetBits& set, CharType character)
{
    if (sizeof(CharType) > 1 && character > 255)
        return false;
    return set.bits[static_cast<uint8_t>(character) >> 6] & (1ull << (character & 63));
}

// At which of sixteen characters from `begin` on a match can begin by FlatProgram::startTable.
struct StartCandidates {
    static constexpr unsigned stride = SIMD::stride<uint8_t>;
    static constexpr unsigned bitsPerCharacter = SIMD::bitsPerLaneInMask<uint8_t>;
    static constexpr uint64_t oneBitPerCharacter = ~0ull / ((1ull << bitsPerCharacter) - 1);

    // The first from `from` on.
    ALWAYS_INLINE std::optional<unsigned> find(unsigned from) const
    {
        if (from - begin >= stride)
            return std::nullopt;
        uint64_t rest = mask >> ((from - begin) * bitsPerCharacter);
        if (!rest)
            return std::nullopt;
        return from + std::countr_zero(rest) / bitsPerCharacter;
    }

    unsigned begin { std::numeric_limits<unsigned>::max() - stride };
    uint64_t mask { 0 };
};

// An UnguardedRun stands for the turns of a loop but takes no steps, so the limit on steps does not stop a search that walks the same characters from every place: \s*(?:(?!-->).)*-->$.
// Such a search keeps, for each set and each block of the subject, where a run ends that comes to the begin of the block.
class UnguardedRunEnds {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(UnguardedRunEnds);
public:
    static constexpr unsigned leastBlockShift = 4;
    static constexpr unsigned leastLengthWorthKeeping = 2 << leastBlockShift;

    UnguardedRunEnds(const FlatProgram& program, unsigned startOffset, unsigned length)
        : m_blockShift(blockShiftFor(program.characterSets.size(), length - startOffset))
        , m_startBlock(startOffset >> m_blockShift)
    {
    }

    NEVER_INLINE ~UnguardedRunEnds() = default;

    template<typename CharType>
    NEVER_INLINE unsigned find(const FlatProgram& program, unsigned set, const CharType* input, unsigned length, unsigned position)
    {
        const CharacterSetBits& members = program.characterSets[set];
        ASSERT(!members.wideRangeCount && !members.invertsWideRanges);
        const unsigned firstBlock = (position >> m_blockShift) + 1;
        unsigned block = firstBlock;
        for (;; ++block) {
            unsigned beginOfBlock = block << m_blockShift;
            unsigned limit = std::min(beginOfBlock, length);
            while (position < limit && input[position] <= 0xff && contains(members, { }, static_cast<Latin1Character>(input[position])))
                ++position;
            if (position < beginOfBlock)
                break;
            if (unsigned end = knownEnd(set, block)) {
                position = end;
                break;
            }
        }
        if (block != firstBlock)
            keep(set, firstBlock, block - 1, position);
        return position;
    }

private:
    // Blocks are as long as it takes for every set to have room: a run whose end could not be kept would be walked again from every place.
    static unsigned blockShiftFor(uint64_t sets, unsigned units)
    {
        constexpr uint64_t maxEntries = 32 * MB / sizeof(uint32_t);
        unsigned shift = leastBlockShift;
        while (sets * (units >> shift) > maxEntries)
            ++shift;
        return shift;
    }

    // From where the search starts, so that each match of a global search pays for its own part of the subject. No lookbehind holds such a run: its terms have no follow sets.
    size_t indexOf(unsigned block) const
    {
        ASSERT(block >= m_startBlock);
        return block - m_startBlock;
    }

    // 0: not known.
    unsigned knownEnd(unsigned set, unsigned block) const { return set < m_ends.size() && indexOf(block) < m_ends[set].size() ? m_ends[set][indexOf(block)] : 0; }

    NEVER_INLINE void keep(unsigned set, unsigned firstBlock, unsigned lastBlock, unsigned end)
    {
        if (set >= m_ends.size())
            m_ends.grow(set + 1);
        auto& ends = m_ends[set];
        size_t oldSize = ends.size();
        if (size_t size = indexOf(lastBlock) + 1; size > oldSize) {
            if (!ends.tryGrow(size))
                return;
            zeroSpan(ends.mutableSpan().subspan(oldSize));
        }
        for (unsigned block = firstBlock; block <= lastBlock; ++block)
            ends[indexOf(block)] = end;
    }

    const unsigned m_blockShift;
    const unsigned m_startBlock;
    Vector<Vector<uint32_t>> m_ends;
};

struct StartSearch {
    const unsigned startOffset;
    StartCandidates candidates { };
    RequiredTextPlaces requiredTextPlaces { };
    // Skips positions that the required strings or the preceding unit rule out. The tables are always checked.
    bool skipsStarts { true };
};

template<typename CharType> static unsigned findStartBehindFailedRun(const FlatProgram&, const CharType* input, unsigned length, unsigned from, unsigned next, StartSearch&);
template<typename CharType> static unsigned findStartByPair(const FlatProgram&, const CharType* input, unsigned length, unsigned from, StartSearch&);

// Zeros behind the copy. memcpy() of a length that nobody knows is a call.
static ALWAYS_INLINE void copyFewerThanTwoVectors(uint8_t* to, const uint8_t* from, size_t count)
{
    memset(to, 0, 2 * StartCandidates::stride);
    auto copyBothEnds = [&]<size_t size>(std::integral_constant<size_t, size>) ALWAYS_INLINE_LAMBDA {
        memcpy(to, from, size);
        memcpy(to + count - size, from + count - size, size);
    };
    if (count >= 16)
        copyBothEnds(std::integral_constant<size_t, 16> { });
    else if (count >= 8)
        copyBothEnds(std::integral_constant<size_t, 8> { });
    else if (count >= 4)
        copyBothEnds(std::integral_constant<size_t, 4> { });
    else if (count) {
        to[0] = from[0];
        to[count >> 1] = from[count >> 1];
        to[count - 1] = from[count - 1];
    }
}

// A program with required texts has no run behind fixed steps.
enum class SkipsStarts : bool { No, BehindFailedRun };

// The first place from `from` on where a match can begin by the tables. Past the end: none.
template<typename CharType, SkipsStarts skipsStarts>
static ALWAYS_INLINE unsigned findStartByTables(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, StartSearch& search)
{
    unsigned none = length + 1;
    bool keepsPlaces = true;
    StartCandidates& candidates = search.candidates;
    unsigned depth = program.startTableDepth;
    auto entryOf = [&](unsigned at) -> unsigned {
        unsigned character = input[at];
        return program.startTable[sizeof(CharType) == 1 || character < 256 ? character : 256];
    };
    // A place of the table is a character, which takes two units if it is a surrogate pair. No character starts inside a pair.
    auto canBeginAt = [&](unsigned at) {
        if constexpr (sizeof(CharType) > 1) {
            if (program.decodesSurrogatePairs) {
                if (at && U16_IS_TRAIL(input[at]) && U16_IS_LEAD(input[at - 1]))
                    return false;
                for (unsigned place = 0; place < depth && at < length; ++place, ++at) {
                    if (!(entryOf(at) >> place & 1))
                        return false;
                    if (U16_IS_LEAD(input[at]) && at + 1 < length && U16_IS_TRAIL(input[at + 1]))
                        ++at;
                }
                return true;
            }
        }
        for (unsigned place = 0; place < depth; ++place) {
            if (!(entryOf(at + place) >> place & 1))
                return false;
        }
        return true;
    };
    // The tables of low and high bits let through more than the table does. Only a place that is handed out is asked.
    while (auto found = candidates.find(from)) {
        if (canBeginAt(*found))
            return *found;
        from = *found + 1;
    }
    unsigned firstAsked = from;
    auto noneByTables = [&] ALWAYS_INLINE_LAMBDA {
        return program.mayMatchOnlyAtInputEnd && firstAsked <= length ? length : none;
    };
    if constexpr (skipsStarts == SkipsStarts::No) {
        if (!from && program.mayMatchOnlyAtInputStart)
            return 0;
    } else {
        if (from < program.firstStartFoundByTablesAlone) [[unlikely]] {
            if (!program.skipsStartsBehindFailedRuns)
                return 0;
            if (from != search.startOffset) {
                if (program.startScan != FlatStartScan::OneCharacter)
                    return findStartBehindFailedRun(program, input, length, from, from, search);
                size_t found = WTF::find(std::span { input, length }, static_cast<CharType>(program.onlyStartCharacter), from);
                return found == notFound ? noneByTables() : findStartBehindFailedRun(program, input, length, from, found, search);
            }
            // No attempt has failed yet. The places of the table would be handed out without coming here.
            keepsPlaces = false;
        }
    }
    if (program.startScan != FlatStartScan::Table) {
        if (program.startScan == FlatStartScan::OneCharacter) {
            size_t found = WTF::find(std::span { input, length }, static_cast<CharType>(program.onlyStartCharacter), from);
            return found == notFound ? noneByTables() : found;
        }
        if (from <= length && length - from >= FlatProgram::leastLengthSearchedByStartPair)
            return findStartByPair(program, input, length, from, search);
    }
    if (length < depth)
        return noneByTables();
    unsigned last = length - depth;
    if constexpr (sizeof(CharType) == 1) {
        constexpr unsigned stride = StartCandidates::stride;
        static_assert(FlatProgram::maxStartTableDepth == 4 && FlatProgram::maxStartTableDepth <= stride);
        auto lowBits = SIMD::load(program.startTableOfLowBits.data());
        auto highBits = SIMD::load(program.startTableOfHighBits.data());
        auto placesOf = [&](const uint8_t* characters) {
            auto sixteen = SIMD::load(characters);
            return simde_vandq_u8(simde_vqtbl1q_u8(lowBits, simde_vandq_u8(sixteen, simde_vdupq_n_u8(0xf))), simde_vqtbl1q_u8(highBits, simde_vshrq_n_u8(sixteen, 4)));
        };
        auto nextPlaces = lowBits;
        unsigned nextPlacesBegin = none;
        if (from - candidates.begin < stride)
            from = candidates.begin + stride;
        else if (from == search.startOffset && from <= last && length - from < 2 * stride) {
            // The text is shorter than two vectors, and looking through a copy of it costs as much as an attempt. A match at the first place, and a text of few places, are found sooner without.
            if ((entryOf(from) & 1) && canBeginAt(from))
                return from;
            if (last - from < stride / 2) {
                while (++from <= last) {
                    if (canBeginAt(from))
                        return from;
                }
                return noneByTables();
            }
        }
        for (;; from += stride) {
            if (from > last)
                return noneByTables();
            const uint8_t* characters = std::bit_cast<const uint8_t*>(input + from);
            uint8_t endOfInput[2 * stride];
            if (length - from < 2 * stride) {
                copyFewerThanTwoVectors(endOfInput, characters, length - from);
                characters = endOfInput;
            }
            auto places = nextPlacesBegin == from ? nextPlaces : placesOf(characters);
            uint64_t mask;
            if (depth == 1)
                mask = SIMD::laneMask(simde_vtstq_u8(places, simde_vdupq_n_u8(1))) & StartCandidates::oneBitPerCharacter;
            else {
                nextPlaces = placesOf(characters + stride);
                nextPlacesBegin = from + stride;
                auto found = simde_vandq_u8(places, simde_vdupq_n_u8(1));
                found = simde_vorrq_u8(found, simde_vandq_u8(simde_vextq_u8(places, nextPlaces, 1), simde_vdupq_n_u8(2)));
                found = simde_vorrq_u8(found, simde_vandq_u8(simde_vextq_u8(places, nextPlaces, 2), simde_vdupq_n_u8(4)));
                found = simde_vorrq_u8(found, simde_vandq_u8(simde_vextq_u8(places, nextPlaces, 3), simde_vdupq_n_u8(8)));
                mask = SIMD::laneMask(simde_vceqq_u8(found, simde_vdupq_n_u8(0xf))) & StartCandidates::oneBitPerCharacter;
            }
            if (last - from < stride - 1)
                mask &= (1ull << ((last - from + 1) * StartCandidates::bitsPerCharacter)) - 1;
            for (; mask; mask &= mask - 1) {
                unsigned place = from + std::countr_zero(mask) / StartCandidates::bitsPerCharacter;
                if (canBeginAt(place)) {
                    if (keepsPlaces) {
                        candidates.begin = from;
                        candidates.mask = mask;
                    }
                    return place;
                }
            }
        }
    }
    if (program.onlyStart) {
        char32_t start = *program.onlyStart;
        bool isPair = !U_IS_BMP(start);
        for (;; ++from) {
            size_t found = WTF::find(std::span { input, length }, static_cast<CharType>(isPair ? U16_LEAD(start) : start), from);
            if (found == notFound || found > last)
                return noneByTables();
            from = found;
            if (isPair && (from + 1 == length || input[from + 1] != U16_TRAIL(start)))
                continue;
            if (canBeginAt(from))
                return from;
        }
    }
    for (; from <= last; ++from) {
        if (canBeginAt(from))
            return from;
    }
    return noneByTables();
}

// As findStartBehindFailedRun(), with runs that never go back in front of the last run, as in \[[^\]]*\].*?#. An attempt goes one way through the steps and runs at its start, and further right than any attempt before it. Where it enters a run at or in front of the place where that run
// stopped in an attempt that failed, it stops there too, or has only ends that the last run has tried, and the search from there depends on the position alone. So it fails as well.
// The attempt at from - 1 has failed. No match begins in [from, next).
template<typename CharType>
static NEVER_INLINE unsigned findStartBehindFailedRuns(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, unsigned next, StartSearch& search)
{
    auto isIn = [&](unsigned set, CharType unit) ALWAYS_INLINE_LAMBDA {
        const CharacterSetBits& members = program.characterSets[set];
        return unit > 0xff ? wideRangesContain(program.wideRanges.span(), members, unit) : contains(members, program.wideRanges.span(), static_cast<Latin1Character>(unit));
    };
    // One more than the place where each run stopped in the last attempt that failed behind it. 0: in none.
    std::array<unsigned, FlatProgram::maxStepsAndRunsAtStart> stops { };
    // Behind these no run has such a place.
    unsigned stepsAndRunsWorthWalking = program.numberOfStepsAndRunsAtStart;
    // Whether an attempt there fails for what is known. If it does, it adds to what is known, and firstStartLeft says where the next one can begin.
    unsigned firstStartLeft = 0;
    auto fails = [&](unsigned position, bool isKnownToFail) {
        std::array<unsigned, FlatProgram::maxStepsAndRunsAtStart> stopsOfThis { };
        unsigned passed = 0;
        bool hasPassedRun = false;
        firstStartLeft = position + 1;
        for (; passed < stepsAndRunsWorthWalking; ++passed) {
            auto [set, isRun] = program.stepsAndRunsAtStart[passed];
            if (!isRun) {
                if (position < length && isIn(set, input[position++]))
                    continue;
                isKnownToFail = true;
                break;
            }
            if (position < stops[passed]) {
                // Behind steps alone, every start up to the one that enters the run where it stopped does the same.
                if (!hasPassedRun)
                    firstStartLeft = stops[passed] - passed;
                isKnownToFail = true;
                break;
            }
            hasPassedRun = true;
            if (!isKnownToFail && passed + 1 == stepsAndRunsWorthWalking)
                break;
            while (position < length && isIn(set, input[position]))
                ++position;
            stopsOfThis[passed] = position + 1;
        }
        if (isKnownToFail) {
            for (unsigned i = 0; i < passed; ++i)
                stops[i] = std::max(stops[i], stopsOfThis[i]);
        }
        return isKnownToFail;
    };
    next = findStartByTables<CharType, SkipsStarts::No>(program, input, length, next, search);
    if (from != search.startOffset && next <= length) {
        fails(from - 1, true);
        while (stepsAndRunsWorthWalking && !stops[stepsAndRunsWorthWalking - 1])
            --stepsAndRunsWorthWalking;
        while (stepsAndRunsWorthWalking && fails(next, false)) {
            next = findStartByTables<CharType, SkipsStarts::No>(program, input, length, firstStartLeft, search);
            if (next > length)
                break;
        }
    }
    // A place kept there would be handed out without coming here.
    search.candidates = { };
    return next;
}

// \[.+?\]\(# on a line of a thousand brackets walks from every bracket to the end of the line: the time grows with the square of the length.
// But the attempt at from - 1 has failed. If it got through the steps in front of the run, the run has tried every end up to where its members stop, and the rest has failed at each.
// An attempt that enters the run at or in front of that place has only ends among those, so no match begins there.
// No match begins in [from, next).
template<typename CharType>
static NEVER_INLINE unsigned findStartBehindFailedRun(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, unsigned next, StartSearch& search)
{
    const auto& run = program.runBehindFixedSteps;
    auto isIn = [&](unsigned set, CharType unit) ALWAYS_INLINE_LAMBDA {
        const CharacterSetBits& members = program.characterSets[set];
        return unit > 0xff ? wideRangesContain(program.wideRanges.span(), members, unit) : contains(members, program.wideRanges.span(), static_cast<Latin1Character>(unit));
    };
    // Where the run of the failed attempt stopped, if the next attempt, which enters the run at `entry`, would enter it at or in front of that place.
    auto endOfRunThatHolds = [&](unsigned entry) -> std::optional<unsigned> {
        unsigned end = from - 1;
        for (unsigned i = 0; i < run.steps; ++i, ++end) {
            if (!isIn(run.stepSets[i], input[end]))
                return std::nullopt;
        }
        while (end < entry && isIn(run.runSet, input[end]))
            ++end;
        if (end < entry)
            return std::nullopt;
        while (end < length && isIn(run.runSet, input[end]))
            ++end;
        return end;
    };
    for (bool hasSkipped = from == search.startOffset;; hasSkipped = true) {
        next = findStartByTables<CharType, SkipsStarts::No>(program, input, length, next, search);
        if (hasSkipped || next > length)
            break;
        unsigned entry = next + run.steps;
        if (entry > length) [[unlikely]] {
            if (run.steps == FlatProgram::RunBehindFixedSteps::moreStepsThanUnits)
                return findStartBehindFailedRuns(program, input, length, from, next, search);
            break;
        }
        auto end = endOfRunThatHolds(entry);
        if (!end)
            break;
        next = *end - run.steps + 1;
    }
    // A place kept there would be handed out without coming here.
    search.candidates = { };
    return next;
}

template<typename CharType> static unsigned findStartOfMatch(const FlatProgram&, const CharType* input, unsigned length, unsigned from, StartSearch&);
template<typename CharType> static unsigned findStartWithTables(const FlatProgram&, const CharType* input, unsigned length, unsigned from, StartSearch&);

// See FlatProgram::precedingUnits.
template<typename CharType>
static NEVER_INLINE unsigned findStartAfterUnit(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, StartSearch& search)
{
    const auto& preceding = *program.precedingUnits;
    for (; from <= length; ++from) {
        if (program.startScan != FlatStartScan::PrecedingUnitOnly)
            from = findStartWithTables(program, input, length, from, search);
        if (from > length || !search.skipsStarts)
            return from;
        if (!from) {
            if (preceding.mayBeAbsent)
                return from;
            continue;
        }
        unsigned unit = input[from - 1];
        if (sizeof(CharType) > 1 && unit > 0xff ? preceding.mayBeWide : preceding.latin1[unit >> 6] >> (unit & 63) & 1)
            return from;
    }
    return from;
}

// See FlatProgram::startPair.
template<typename CharType>
static NEVER_INLINE unsigned findStartByPair(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, StartSearch& search)
{
    using UnsignedType = SameSizeUnsignedInteger<CharType>;
    constexpr unsigned stride = SIMD::stride<UnsignedType>;
    const auto& pair = program.startPair;
    unsigned depth = program.startTableDepth;
    const UnsignedType* units = std::bit_cast<const UnsignedType*>(input);
    auto first = SIMD::splat<UnsignedType>(pair.first);
    auto second = SIMD::splat<UnsignedType>(pair.second);
    auto firstCaseMask = SIMD::splat<UnsignedType>(pair.firstCaseMask);
    auto secondCaseMask = SIMD::splat<UnsignedType>(pair.secondCaseMask);
    static_assert(stride + FlatProgram::maxStartTableDepth < FlatProgram::leastLengthSearchedByStartPair);
    const UnsignedType* cursor = units + from;
    const UnsignedType* lastWithVector = units + (length - stride - depth);
    while (cursor <= lastWithVector) {
        auto isFirst = SIMD::equal(SIMD::bitOr(SIMD::load(cursor + pair.firstPlace), firstCaseMask), first);
        auto isSecond = SIMD::equal(SIMD::bitOr(SIMD::load(cursor + pair.secondPlace), secondCaseMask), second);
        auto pairs = SIMD::bitAnd(isFirst, isSecond);
        if (!SIMD::isNonZero(pairs)) {
            cursor += stride;
            continue;
        }
        cursor += *SIMD::findFirstNonZeroIndex(pairs);
        bool canBegin = true;
        for (unsigned place = 0; place < depth && canBegin; ++place) {
            unsigned unit = cursor[place];
            canBegin = program.startTable[sizeof(CharType) == 1 || unit < 256 ? unit : 256] >> place & 1;
        }
        if (canBegin)
            return static_cast<unsigned>(cursor - units);
        ++cursor;
    }
    return findStartWithTables(program, input, length, static_cast<unsigned>(cursor - units), search);
}

// See FlatProgram::asksRequiredTextsLate.
template<typename CharType>
static NEVER_INLINE unsigned findStartBehindLateSearchForTexts(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, StartSearch& search)
{
    // Not 0: the first attempt, of which the texts may say nothing, has been made, and this search is not made again.
    search.requiredTextPlaces = { 1, 0 };
    unsigned next = nextStartWithRequiredTexts(program.requiredTexts, std::span { input, length }, from, search.requiredTextPlaces);
    if (next >= length)
        return next;
    return findStartWithTables(program, input, length, from, search);
}

template<typename CharType>
static ALWAYS_INLINE unsigned findStartWithTablesInline(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, StartSearch& search)
{
    constexpr unsigned enough = FlatProgram::unitsWalkedBeforeTextsAreAsked;
    auto isTimeToAskTexts = [&] ALWAYS_INLINE_LAMBDA {
        return !search.requiredTextPlaces[0] && from - search.startOffset >= enough && from <= length && length - from >= enough && search.skipsStarts;
    };
    if (program.requiredTexts.isEmpty() || (program.asksRequiredTextsLate && !isTimeToAskTexts()))
        return findStartByTables<CharType, SkipsStarts::BehindFailedRun>(program, input, length, from, search);
    if (program.asksRequiredTextsLate)
        return findStartBehindLateSearchForTexts(program, input, length, from, search);
    if (!search.skipsStarts) [[unlikely]]
        return program.startScan == FlatStartScan::RequiredTextsAlone ? from : findStartByTables<CharType, SkipsStarts::No>(program, input, length, from, search);
    for (;;) {
        if (!search.requiredTextPlaces[0] || !canBeginByKnownPlaces(program.requiredTexts, length, from, search.requiredTextPlaces))
            from = nextStartWithRequiredTexts(program.requiredTexts, std::span { input, length }, from, search.requiredTextPlaces);
        if (from > length || program.startScan == FlatStartScan::RequiredTextsAlone)
            return from;
        unsigned next = findStartByTables<CharType, SkipsStarts::No>(program, input, length, from, search);
        if (next == from || next > length)
            return next;
        from = next;
    }
}

template<typename CharType>
static NEVER_INLINE unsigned findStartWithTables(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, StartSearch& search)
{
    return findStartWithTablesInline(program, input, length, from, search);
}

// The first position at or after `from` where a match can begin, or one past the end. Out of line so that its loops do not take registers from Machine::run().
template<typename CharType>
static NEVER_INLINE unsigned findStartOfMatch(const FlatProgram& program, const CharType* input, unsigned length, unsigned from, StartSearch& search)
{
    if (program.precedingUnits) [[unlikely]]
        return findStartAfterUnit(program, input, length, from, search);
    return findStartWithTablesInline(program, input, length, from, search);
}

// failedOp: the last op that failed. Whatever the attempt wrote and did not undo, it wrote on its path to that op.
static NEVER_INLINE void resetCaptures(const FlatProgram& program, unsigned* output, size_t failedOp)
{
    FlatProgram::SlotRange range { 2, (program.numSubpatterns + 1) * 2 };
    if (!program.dirtyCaptureRanges.isEmpty())
        range = program.dirtyCaptureRanges[failedOp];
    for (unsigned i = range.begin; i < range.end; ++i)
        output[i] = offsetNoMatch;
}

// The characters around the last one from 256 up that was looked for in a set, as far as the set treats them alike: the letters of one script lie side by side.
struct WideNeighbors {
    template<typename Character>
    ALWAYS_INLINE bool contains(std::span<const CharacterRange> wideRanges, const CharacterSetBits& wanted, Character character)
    {
        if (set != &wanted || character < first || character > last) [[unlikely]]
            find(wideRanges, wanted, character);
        return areInSet;
    }

    template<typename Character>
    NEVER_INLINE void find(std::span<const CharacterRange> wideRanges, const CharacterSetBits& wanted, Character character)
    {
        auto ranges = wideRanges.subspan(wanted.firstWideRange, wanted.wideRangeCount);
        auto next = std::ranges::upper_bound(ranges, character, { }, &CharacterRange::begin);
        bool isInRange = next != ranges.begin() && character <= (next - 1)->end;
        set = &wanted;
        first = next == ranges.begin() ? 0x100 : isInRange ? (next - 1)->begin : (next - 1)->end + 1;
        last = isInRange ? (next - 1)->end : next == ranges.end() ? 0x10ffff : next->begin - 1;
        areInSet = isInRange != wanted.invertsWideRanges;
    }

    const CharacterSetBits* set { nullptr };
    char32_t first { 0 };
    char32_t last { 0 };
    bool areInSet { false };
};

// As Interpreter::tryConsumeBackReference(). Only outside unicode mode is a character from 128 up never the same as an ASCII one.
static ALWAYS_INLINE bool areEqualIgnoringCase(char32_t expected, char32_t actual, bool isUnicodeMode)
{
    if (expected == actual)
        return true;
    if (!isUnicodeMode && (isASCII(expected) || isASCII(actual)))
        return toASCIIUpper(expected) == toASCIIUpper(actual);
    if (isUnicodeMode)
        return areUnicodeCanonicallyEquivalent(expected, actual);
    ASSERT(U_IS_BMP(expected) && U_IS_BMP(actual));
    return areUCS2CanonicallyEquivalent(static_cast<char16_t>(expected), static_cast<char16_t>(actual));
}

static constexpr char32_t noCharacter = std::numeric_limits<char32_t>::max();

// As Interpreter::InputStream::reread(): see FlatProgram::decodesSurrogatePairs.
static NEVER_INLINE char32_t characterAtSurrogate(const char16_t* input, unsigned length, unsigned at)
{
    char32_t unit = input[at];
    if (U16_IS_SURROGATE_LEAD(unit))
        return at + 1 < length && U16_IS_TRAIL(input[at + 1]) ? U16_GET_SUPPLEMENTARY(unit, input[at + 1]) : unit;
    return at && U16_IS_LEAD(input[at - 1]) ? noCharacter : unit;
}

// An open-addressing table for FlatProgram::captureKeyedMemoRows. A slot holds the key (the index of op and position, plus 1), the entry, and the live capture bounds, or the text between them: see keyOfCapturedText(). Dead bounds are stored as 0.
// When every probed slot is taken, the first one is overwritten, which only costs a repeated search.
struct CaptureKeyedMemoTable {
    static constexpr unsigned maxProbes = 8;
    static constexpr size_t initialSlotCount = 1024;

    CaptureKeyedMemoTable(unsigned boundCount, size_t maxSlotCount)
        : boundCount(boundCount)
        , maxSlotCount(maxSlotCount)
    {
    }

    size_t slotSize() const { return 2 + boundCount; }
    uint32_t* slotAt(size_t place) { return words.mutableSpan().data() + (place & (count - 1)) * slotSize(); }

    size_t firstProbeIndex(uint32_t key, const uint32_t* bounds) const
    {
        constexpr uint64_t multiplier = 0x9e3779b97f4a7c15ull;
        uint64_t hash = key * multiplier;
        for (unsigned i = 0; i < boundCount; ++i)
            hash = (hash ^ bounds[i]) * multiplier;
        return hash >> 32;
    }

    // Returns the matching slot, an empty slot, or nullptr.
    uint32_t* find(size_t first, uint32_t key, const uint32_t* bounds)
    {
        for (unsigned i = 0; i < maxProbes; ++i) {
            uint32_t* slot = slotAt(first + i);
            if (!slot[0])
                return slot;
            if (slot[0] != key)
                continue;
            bool isSame = true;
            for (unsigned bound = 0; bound < boundCount; ++bound)
                isSame &= slot[2 + bound] == bounds[bound];
            if (isSame)
                return slot;
        }
        return nullptr;
    }

    uint32_t* insert(uint32_t key, const uint32_t* bounds)
    {
        size_t first = firstProbeIndex(key, bounds);
        uint32_t* slot = find(first, key, bounds);
        if (!slot)
            slot = slotAt(first);
        used += !slot[0];
        slot[0] = key;
        for (unsigned bound = 0; bound < boundCount; ++bound)
            slot[2 + bound] = bounds[bound];
        return slot;
    }

    bool tryResize(size_t newCount)
    {
        Vector<uint32_t> larger;
        if (!larger.tryGrow(newCount * slotSize()))
            return false;
        zeroSpan(larger.mutableSpan());
        Vector<uint32_t> smaller = std::exchange(words, WTF::move(larger));
        size_t oldCount = std::exchange(count, newCount);
        used = 0;
        for (size_t i = 0; i < oldCount; ++i) {
            const uint32_t* slot = smaller.span().data() + i * slotSize();
            if (slot[0])
                insert(slot[0], slot + 2)[1] = slot[1];
        }
        return true;
    }

    // `(\*\*|__|\*|_)(.+?)\1(?!\w)` on emphasis that is never closed: every attempt searches with bounds of its own, so the table never holds an answer, and to ask it costs ten times the step that it could save.
    // So after a long time without an answer the table rests, and most searches are made without it. Rests grow, up to a bound, until an answer ends one. An answer between rests only puts off the next, so that it costs no more than a store.
    // One answer in a rest is enough to end it. For that, the searches from one place in 16 are asked for and entered in a rest too. These are always the same places: of searches picked by turns, one that comes again would seldom have been entered.
    static constexpr unsigned missesBeforeFirstRest = 65536;
    static constexpr unsigned missesBetweenRests = 256;
    static constexpr unsigned leastSearchesPerRest = 256;
    static constexpr unsigned mostSearchesPerRest = 4096;

    static ALWAYS_INLINE bool isSkippedInRest(unsigned row, unsigned position)
    {
        return (row * 0x85ebca6bu + position * 0x9e3779b1u) >> 28;
    }

    void endRest()
    {
        restLeft = 0;
        searchesPerRest = leastSearchesPerRest;
    }

    ALWAYS_INLINE void didFind() { missesLeft = missesBeforeFirstRest; }

    ALWAYS_INLINE void didMiss()
    {
        if (--missesLeft) [[likely]]
            return;
        missesLeft = missesBetweenRests;
        restLeft = searchesPerRest;
        searchesPerRest = std::min(searchesPerRest * 2, mostSearchesPerRest);
    }

    unsigned restLeft { 0 };
    unsigned missesLeft { missesBeforeFirstRest };
    unsigned searchesPerRest { leastSearchesPerRest };

    Vector<uint32_t> words;
    const unsigned boundCount;
    size_t maxSlotCount; // A power of two, as count is.
    size_t count { 0 };
    size_t used { 0 };
};

// A back reference reads the text of its group and not where it lies, so a short text stands for its bounds. Otherwise the table would not help (.)(?:.|b)+(?!\1)\s, which captures at another place in every attempt.
// The highest bit is set in no bound. A group that has not matched is read as an empty one.
template<typename CharType>
static ALWAYS_INLINE std::array<uint32_t, 2> keyOfCapturedText(const CharType* input, unsigned begin, unsigned end)
{
    constexpr uint32_t isText = 1u << 31;
    constexpr unsigned lengthShift = 24;
    constexpr unsigned mostUnits = sizeof(CharType) == 1 ? 7 : 3;
    if (begin == offsetNoMatch || end == offsetNoMatch)
        return { 0, isText };
    const unsigned count = end - begin;
    if (count > mostUnits)
        return { begin, end };
    uint64_t units = 0;
    for (unsigned i = 0; i < count; ++i) {
        CharType unit = input[begin + i];
        // How one is read depends on the unit beside it: see characterAtSurrogate().
        if (U16_IS_SURROGATE(unit))
            return { begin, end };
        units |= static_cast<uint64_t>(unit) << (i * 8 * sizeof(CharType));
    }
    return { static_cast<uint32_t>(units), static_cast<uint32_t>(units >> 32) | count << lengthShift | isText };
}

template<typename CharType>
static NEVER_INLINE uint32_t* findCaptureKeyedSlot(const FlatProgram& program, CaptureKeyedMemoTable& slots, size_t index, const CharType* input, const unsigned* output, unsigned liveCaptureBounds, bool shouldInsert)
{
    uint32_t key = static_cast<uint32_t>(index + 1);
    std::array<uint32_t, 2 * FlatProgram::maxReferencedGroups> bounds;
    for (unsigned i = 0; i < slots.boundCount; i += 2) {
        const unsigned* group = output + program.referencedGroups[i >> 1];
        const unsigned live = liveCaptureBounds >> i & 3;
        std::array<uint32_t, 2> pair { live & 1 ? group[0] : 0, live & 2 ? group[1] : 0 };
        if (live == 3)
            pair = keyOfCapturedText(input, group[0], group[1]);
        bounds[i] = pair[0];
        bounds[i + 1] = pair[1];
    }
    if (!shouldInsert) {
        uint32_t* slot = slots.find(slots.firstProbeIndex(key, bounds.data()), key, bounds.data());
        if (!slot || !slot[0]) {
            slots.didMiss();
            return nullptr;
        }
        slots.didFind();
        return slot;
    }
    if (slots.used >= slots.count / 2 && slots.count < slots.maxSlotCount && !slots.tryResize(slots.count * 4 <= slots.maxSlotCount ? slots.count * 4 : slots.maxSlotCount))
        slots.maxSlotCount = slots.count;
    return slots.insert(key, bounds.data());
}

// Every retry from lowest through highest has failed, and highest is either the end of the stretch or already marked.
static NEVER_INLINE void recordFailedRunSuffix(const FlatProgram& program, const FlatOp& run, const uint32_t* registers, const uint32_t* failedSearches, uint32_t* failedSuffixes, unsigned lowest, unsigned highest)
{
    auto turnBeganAt = [&](unsigned at) {
        for (unsigned turn = program.aroundMemoRow[run.memoRow].turnThatMayTakeNothing; turn; turn = program.turnsThatMayTakeNothing[turn].enclosing) {
            if (registers[program.turnsThatMayTakeNothing[turn].registerIndex] == at)
                return true;
        }
        return false;
    };
    uint32_t turns = 0;
    for (unsigned at = highest;; --at) {
        if (failedSuffixes[at])
            turns = failedSuffixes[at] - 1;
        else {
            if (turnBeganAt(at))
                return;
            if (failedSearches[at])
                turns = std::min<uint32_t>(turns + (failedSearches[at] - 1), matchLimit);
            failedSuffixes[at] = turns + 1;
        }
        if (at == lowest)
            return;
    }
}

// Marked positions always extend to the end of the stretch.
template<typename CharType>
static NEVER_INLINE void recordFailedGreedyRunSuffix(const FlatProgram& program, const FlatOp& run, const uint32_t* registers, const uint32_t* failedSearches, uint32_t* failedSuffixes, const CharType* input, unsigned length, unsigned lowest)
{
    const CharacterSetBits& set = program.characterSets[run.set];
    auto wideRanges = program.wideRanges.span();
    unsigned highest = lowest;
    for (unsigned end = length - run.needed; highest < end && !failedSuffixes[highest]; ++highest) {
        bool isMember = input[highest] > 0xff ? wideRangesContain(wideRanges, set, input[highest]) : contains(set, wideRanges, static_cast<Latin1Character>(input[highest]));
        if (!isMember)
            break;
    }
    recordFailedRunSuffix(program, run, registers, failedSearches, failedSuffixes, lowest, highest);
}

// What a match seldom uses. Separate from Machine for the same reason as FrameStorage.
template<typename CharType>
struct Enclosure {
    static constexpr unsigned lineStartIsUnsatisfiable = std::numeric_limits<unsigned>::max();

    // As Interpreter::matchDotStarEnclosure().
    NEVER_INLINE bool widen(const FlatProgram& program, const FlatOp& op, const CharType* characters, unsigned expressionBegin, unsigned expressionEnd, unsigned* output)
    {
        std::span input { characters, length };
        const CharacterSetBits& newlines = program.characterSets[op.set];
        auto wideRanges = program.wideRanges.span();
        bool isMultiline = op.argument & FlatProgram::enclosureIsMultiline;
        bool beginsLine = op.argument & FlatProgram::enclosureBeginsLine;
        auto isNewline = [&](unsigned at) {
            return contains(newlines, wideRanges, input[at]);
        };
        auto isLineStart = [&](unsigned at) {
            return !at || (isMultiline && isNewline(at - 1));
        };
        auto rejectForLineStart = [&] {
            if (!isMultiline)
                noNewlineBefore = lineStartIsUnsatisfiable;
            return false;
        };
        if (noNewlineBefore == lineStartIsUnsatisfiable)
            return false;

        unsigned begin = startOffset();
        unsigned end = input.size();
        if (op.argument & FlatProgram::enclosureDotMatchesAll) {
            if (beginsLine && !isLineStart(begin)) {
                if (!isMultiline)
                    return rejectForLineStart();
                begin = std::max(begin, noNewlineBefore);
                while (begin < expressionBegin && !isNewline(begin))
                    ++begin;
                if (begin >= expressionBegin) {
                    noNewlineBefore = std::max(noNewlineBefore, expressionBegin);
                    return false;
                }
                ++begin;
            }
        } else {
            unsigned bound = std::max(startOffset(), noNewlineBefore);
            if (expressionBegin > bound) {
                for (begin = expressionBegin - 1; !isNewline(begin); --begin) {
                    if (begin == bound) {
                        noNewlineBefore = expressionBegin;
                        begin = startOffset() - 1;
                        break;
                    }
                }
                ++begin;
            }
            if (beginsLine && !isLineStart(begin))
                return rejectForLineStart();
            end = expressionEnd;
            while (end != input.size() && !isNewline(end))
                ++end;
            if ((op.argument & FlatProgram::enclosureEndsLine) && end != input.size() && !isMultiline)
                return false;
        }
        output[0] = begin;
        output[1] = end;
        return true;
    }

    // A step of a lookbehind stands behind a Choice that goes on behind the step, and always fails. So the search goes on from the frame of the Choice: at the position that the step has written there,
    // or, where the step cannot be made, not at all.
    NEVER_INLINE void readBackward(const FlatProgram& program, const FlatOp& op, const CharType* input, const unsigned* output, uint32_t* registers, FlatFrame& frame)
    {
        unsigned reached = positionBehindStepBackward(program, op, input, frame.position, output, registers);
        if (reached != cannotReadBackward) {
            frame.position = reached;
            return;
        }
        frame.op = program.recordFailureOp * sizeof(FlatOp);
        frame.extra = recordsNothing;
    }

    // Out of line so that the machine does not spill registers in patterns without such runs.
    NEVER_INLINE void continueBackwardRun(const FlatProgram& program, const FlatOp& op, const CharType* input, uint32_t* registers, FlatFrame& frame)
    {
        frame.position = endOfBackwardRun(program, op, input, frame.position, registers);
    }

    static constexpr unsigned cannotReadBackward = std::numeric_limits<unsigned>::max();
    static constexpr uint32_t recordsNothing = std::numeric_limits<uint32_t>::max();

    // The next place where the run can end. The back reference some units behind the run reads a group that is not empty, so the unit there has to be the first of the group:
    // most places fail that test here, without a frame and without a step of the machine.
    unsigned endOfRunBeforeReference(const FlatProgram& program, const FlatOp& op, const CharType* input, unsigned position, const unsigned* output, uint32_t* registers)
    {
        auto step = static_cast<FlatStepBackward>(op.registerIndex);
        const CharacterSetBits& members = program.characterSets[op.set];
        auto isMember = [&](CharType unit) ALWAYS_INLINE_LAMBDA {
            return unit > 0xff ? wideRangesContain(program.wideRanges.span(), members, unit) : contains(members, program.wideRanges.span(), static_cast<Latin1Character>(unit));
        };
        unsigned distance = op.target & 0xffff;
        uint32_t& leastEndOfGreedyRun = registers[op.target >> 16];
        // Ends from here down are left to try.
        unsigned greatest = position - 1;
        if (step == FlatStepBackward::GreedyRunBeforeReference) {
            unsigned begin = position;
            while (position < length && isMember(input[position]))
                ++position;
            if (position - begin < op.needed)
                return cannotReadBackward;
            leastEndOfGreedyRun = begin + op.needed;
            greatest = position;
        } else if (step == FlatStepBackward::ShorterGreedyRunBeforeReference && position == leastEndOfGreedyRun)
            return cannotReadBackward;

        unsigned begin = output[op.argument];
        bool groupIsOpen = op.laterFirstSet;
        // An open group that began at the end of the input has no first unit to read.
        bool readsNothing = begin == offsetNoMatch || begin == length || (!groupIsOpen && (output[op.argument + 1] == offsetNoMatch || output[op.argument + 1] == begin));
        unsigned last = length >= op.needed ? length - op.needed : 0;
        if (readsNothing) {
            // The run can end anywhere.
            if (step != FlatStepBackward::LazyRunBeforeReference)
                return greatest;
            return position < last && isMember(input[position]) ? position + 1 : cannotReadBackward;
        }

        // A set with every Latin-1 character stands for: not known.
        const FirstSetBits& following = program.firstSets[op.firstSet];
        bool anythingCanFollow = !~(following.bits[0] & following.bits[1] & following.bits[2] & following.bits[3]);
        auto canFollow = [&](CharType unit) ALWAYS_INLINE_LAMBDA {
            return anythingCanFollow || isInFirstSet(following, unit);
        };
        const CharType* atReference = input + distance;
        CharType first = input[begin];
        unsigned endsWithReference = length > distance ? length - distance : 0;
        if (step == FlatStepBackward::LazyRunBeforeReference) {
            last = std::min(last, endsWithReference ? endsWithReference - 1 : 0);
            while (position < last && isMember(input[position])) {
                ++position;
                if (atReference[position] == first && canFollow(input[position]))
                    return position;
            }
            return cannotReadBackward;
        }
        unsigned least = leastEndOfGreedyRun;
        for (unsigned end = std::min(greatest + 1, endsWithReference); end > least;) {
            --end;
            if (atReference[end] == first && canFollow(input[end]))
                return end;
        }
        // An open group is empty, and the reference reads nothing, if the run ends where the group began. No end is less.
        bool canLeaveGroupEmpty = groupIsOpen && op.laterFirstSet == 1 && least == begin;
        return canLeaveGroupEmpty ? least : cannotReadBackward;
    }

    // The next place where a run of a lookbehind can end, and what stands in front of the run in the pattern can come to an end too. A step reads one unit: the pattern decodes no surrogate pairs.
    NEVER_INLINE unsigned endOfBackwardRun(const FlatProgram& program, const FlatOp& op, const CharType* input, unsigned position, uint32_t* registers)
    {
        const CharacterSetBits& members = program.characterSets[op.set];
        const std::array<uint64_t, 4> latin1Members = members.bits;
        auto isMember = [&](CharType unit) ALWAYS_INLINE_LAMBDA {
            if (sizeof(CharType) > 1 && unit > 0xff) [[unlikely]]
                return wideRangesContain(program.wideRanges.span(), members, unit);
            return !!(latin1Members[static_cast<uint8_t>(unit) >> 6] >> (unit & 63) & 1);
        };
        auto canEndAt = [&](unsigned at) ALWAYS_INLINE_LAMBDA {
            const FirstSetBits& preceding = program.firstSets[op.firstSet];
            if (preceding.atEnd)
                return true;
            return at && (input[at - 1] > 0xff || isInFirstSet(preceding, input[at - 1]));
        };
        unsigned begin = position;
        switch (static_cast<FlatStepBackward>(op.registerIndex)) {
        case FlatStepBackward::PossessiveRun:
        case FlatStepBackward::GreedyRun:
            while (position && isMember(input[position - 1]))
                --position;
            stepsReadBackward += begin - position;
            if (static_cast<FlatStepBackward>(op.registerIndex) == FlatStepBackward::PossessiveRun) {
                if (canEndAt(position))
                    return position;
                stepsReadBackward += begin - position;
                return cannotReadBackward;
            }
            registers[op.argument] = begin;
            for (; position <= begin; ++position) {
                if (canEndAt(position))
                    return position;
            }
            return cannotReadBackward;
        case FlatStepBackward::ShorterGreedyRun:
            for (unsigned greatest = registers[op.argument]; position < greatest;) {
                if (canEndAt(++position)) {
                    stepsReadBackward += 2 * (position - begin);
                    return position;
                }
            }
            stepsReadBackward += 2 * (position - begin);
            return cannotReadBackward;
        case FlatStepBackward::LazyRun:
            while (position && isMember(input[position - 1])) {
                if (canEndAt(--position)) {
                    stepsReadBackward += 3 * (begin - position);
                    return position;
                }
            }
            stepsReadBackward += 3 * (begin - position);
            return cannotReadBackward;
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
    }

    unsigned positionBehindStepBackward(const FlatProgram& program, const FlatOp& op, const CharType* input, unsigned position, const unsigned* output, uint32_t* registers)
    {
        switch (static_cast<FlatStepBackward>(op.registerIndex)) {
        case FlatStepBackward::LazyRunBeforeReference:
        case FlatStepBackward::GreedyRunBeforeReference:
        case FlatStepBackward::ShorterGreedyRunBeforeReference:
            return endOfRunBeforeReference(program, op, input, position, output, registers);
        case FlatStepBackward::PossessiveRun:
        case FlatStepBackward::GreedyRun:
        case FlatStepBackward::ShorterGreedyRun:
        case FlatStepBackward::LazyRun:
            return endOfBackwardRun(program, op, input, position, registers);
        case FlatStepBackward::NeedsInput:
            return position >= op.needed ? position : cannotReadBackward;
        case FlatStepBackward::Set: {
            // As Interpreter::InputStream::tryReadBackward(): what is read ends at the position even where that lies inside a surrogate pair.
            if (!position)
                return cannotReadBackward;
            char32_t character = input[--position];
            if constexpr (sizeof(CharType) > 1) {
                if (U16_IS_TRAIL(character) && program.decodesSurrogatePairs && position && U16_IS_LEAD(input[position - 1]))
                    character = U16_GET_SUPPLEMENTARY(static_cast<char32_t>(input[--position]), character);
            }
            const CharacterSetBits& set = program.characterSets[op.set];
            bool isMember = character > 0xff ? wideRangesContain(program.wideRanges.span(), set, character) : contains(set, program.wideRanges.span(), static_cast<Latin1Character>(character));
            return isMember ? position : cannotReadBackward;
        }
        case FlatStepBackward::BackReference: {
            unsigned begin = output[op.argument];
            unsigned end = output[op.argument + 1];
            if (begin == offsetNoMatch || end == offsetNoMatch)
                return position;
            unsigned count = end - begin;
            if (position < count)
                return cannotReadBackward;
            position -= count;
            for (unsigned i = 0; i < count; ++i) {
                if (input[begin + i] != input[position + i] && !(op.needed && areEqualIgnoringCase(input[begin + i], input[position + i], op.target)))
                    return cannotReadBackward;
            }
            return position;
        }
        case FlatStepBackward::None:
            break;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    ALWAYS_INLINE JSRegExpResult resultUnlessGivenUp(const FlatProgram& program, JSRegExpResult result) const
    {
        if constexpr (sizeof(CharType) > 1) {
            if (hasMetSurrogate && program.decodesSurrogatePairs)
                return JSRegExpResult::JITCodeFailure;
        }
        return result;
    }

    NEVER_INLINE void didWalkLongUnguardedRun(const FlatProgram& program, unsigned begin, unsigned end)
    {
        constexpr uint64_t walksBeforeKeepingEnds = 8;
        constexpr unsigned leastUnitsOfWalk = 256;
        unitsOfLongUnguardedRuns += end - begin;
        if (unitsOfLongUnguardedRuns > walksBeforeKeepingEnds * std::max(end - startOffset(), leastUnitsOfWalk))
            unguardedRunEnds = makeUnique<UnguardedRunEnds>(program, startOffset(), length);
    }

    unsigned startOffset() const { return startSearch.startOffset; }

    StartSearch startSearch;
    const unsigned length;
    const unsigned steps;
    unsigned noNewlineBefore { startSearch.startOffset };
    // As many as it takes to read them a character at a time, since the machine last counted them.
    unsigned stepsReadBackward { 0 };
    uint64_t unitsOfLongUnguardedRuns { 0 };
    std::unique_ptr<UnguardedRunEnds> unguardedRunEnds { };
    struct Nothing { };
    NO_UNIQUE_ADDRESS std::conditional_t<sizeof(CharType) == 1, Nothing, bool> hasMetSurrogate { }; // See FlatProgram::decodesSurrogatePairs.
    NO_UNIQUE_ADDRESS std::conditional_t<sizeof(CharType) == 1, Nothing, WideNeighbors> neighbors { };
};

// Every character of [begin, end) is in the set. Empty: nothing known.
struct KnownRun {
    unsigned begin { 0 };
    unsigned end { 0 };
};

struct MemoTableParts {
    CaptureKeyedMemoTable& captureKeyedTable;
    bool tracksRunSuffixes;
    // Places that runs may still pass by because the search from there has failed. Without rows for run suffixes these grow with the square of the subject, and no step counts them.
    uint64_t placesLeftToPass;
    // Whether a failed search of a capture-keyed row that has read no back reference is entered by its position alone.
    bool entersCaptureKeyedRowsByPosition;
    // For each character set the run that was read last. A search that comes to it again, or that ends in front of it, does not read it again.
    Vector<KnownRun> knownRuns;
    // The searches whose frames lie below this depth have read a back reference, or have left out a search that may have.
    uint32_t depthOfReferenceReads { 0 };
};

template<typename CharType, bool isFull> static JSRegExpResult matchBehindLimit(const FlatProgram&, const CharType* input, const Enclosure<CharType>&, unsigned* output);
template<typename CharType, bool isFull> static JSRegExpResult matchByPolicy(const FlatProgram&, std::span<const CharType> input, unsigned start, unsigned* output, FlatMatchPolicy);

// remembers: keeps the table of failed searches. See FlatMatchPolicy.
// isFull: can do what few programs need: see FlatProgram::needsFullMachine. It keeps the table where it is given one. The others are kept free of that, since whatever is added to run() costs them registers.
template<typename CharType, bool remembers, bool isFull = false>
struct Machine {
    using Kind = FlatOp::Kind;

    ALWAYS_INLINE Machine(const FlatProgram& program, std::span<const CharType> subject, unsigned start, unsigned* output, Enclosure<CharType>& enclosure, uint32_t* memo = nullptr, MemoTableParts* memoTableParts = nullptr)
        : program(program)
        , ops(program.ops.span().data())
        , characterSets(program.characterSets.span().data())
        , firstSets(program.firstSets.span().data())
        , dispatchClasses(program.dispatchClasses.span().data())
        , dispatchEntries(program.dispatchEntries.span().data())
        , wideRanges(program.wideRanges.span())
        , input(subject.data())
        , length(subject.size())
        , output(output)
        , slots((program.numSubpatterns + 1) * 2)
        , framesOfRegisters(program.framesOfRegisters)
        , enclosure(enclosure)
        , matchStart(start)
        , remainingSteps(goesOnBehindLimit(program, enclosure.steps) ? noLimit : enclosure.steps)
        , memo(memo)
        , memoTableParts(memoTableParts)
    {
        ASSERT(isFull || remembers == !!memo);
    }

    // More steps than any match lives to take, so that the machine has nothing to ask at each step.
    static constexpr uint64_t noLimit = std::numeric_limits<uint64_t>::max();

    // The JIT gives up where its turns run out, and nowhere else. So a program that counts them goes on, and so does one of a pattern that has none: what stands behind it would make the whole search again, and more slowly.
    static bool goesOnBehindLimit(const FlatProgram& program, unsigned steps)
    {
        return steps == matchLimit && (program.countsTurns || !program.jitCountsTurns);
    }

    ALWAYS_INLINE JSRegExpResult run()
    {
        if (matchStart > length)
            return JSRegExpResult::NoMatch;

        FrameStorage frameStorage;
        if (framesOfRegisters >= FrameStorage::inlineFrames) [[unlikely]] {
            if (!frameStorage.grow(0, framesOfRegisters + 1))
                return JSRegExpResult::ErrorNoMemory;
            setFrames(frameStorage.frames(), framesOfRegisters);
        } else
            setFrames(frameStorage.inlineStorage, framesOfRegisters);

        // Whoever finds a match sets the first two.
        unsigned slot = 2;
        for (; slot + 4 <= slots; slot += 4) {
            SIMD::store(SIMD::splat<uint32_t>(offsetNoMatch), output + slot);
            WTF::compilerFence();
        }
        if (slot < slots) {
            output[slot] = offsetNoMatch;
            output[slot + 1] = offsetNoMatch;
        }

        // The size is in code units: a pattern in unicode mode has one only where every step takes a known number of them. The bytecode interpreter and the JIT begin at the same place.
        if (program.endAnchoredFixedSize && length >= *program.endAnchoredFixedSize)
            matchStart = std::max(matchStart, length - *program.endAnchoredFixedSize);

        if (!beginAttempt())
            return JSRegExpResult::NoMatch;

        for (;;) {
            Step step = runOp();
            if (step == Step::AtEnclosure)
                step = leaveMainLoop() ? Step::Matched : Step::Failed;
            if (step == Step::Failed)
                step = backtrack();
            switch (step) {
            case Step::Next:
                ++op;
                continue;
            case Step::Jumped:
                continue;
            case Step::Matched:
                return JSRegExpResult::Match;
            case Step::NoMatch:
                return JSRegExpResult::NoMatch;
            case Step::HitLimit:
                if constexpr (!remembers)
                    return matchBehindLimit<CharType, false>(program, input, enclosure, output);
                if (isFull && !memo)
                    return matchBehindLimit<CharType, true>(program, input, enclosure, output);
                return JSRegExpResult::ErrorHitLimit;
            case Step::NeedsFrames:
                if (!growFrames(frameStorage))
                    return JSRegExpResult::ErrorNoMemory;
                continue;
            case Step::Failed:
            case Step::AtEnclosure:
                break;
            }
            RELEASE_ASSERT_NOT_REACHED();
        }
    }

    // Whoever goes back next takes one step.
    ALWAYS_INLINE void countBackwardSteps()
    {
        if (unsigned steps = std::exchange(enclosure.stepsReadBackward, 0))
            remainingSteps -= std::min<uint64_t>(remainingSteps - 1, steps);
    }

    ALWAYS_INLINE bool leaveMainLoop()
    {
        if constexpr (isFull) {
            if (op->registerIndex) {
                if (static_cast<FlatStepBackward>(op->registerIndex) >= FlatStepBackward::BackReference)
                    noteReferenceRead();
                enclosure.readBackward(program, *op, input, output, registers(), top[-1]);
                countBackwardSteps();
                return false;
            }
        }
        return enclosure.widen(program, *op, input, matchStart, position, output);
    }

    // 0: the search from there has not begun. Else one more than the turns that it began before it failed.
    ALWAYS_INLINE uint32_t& memoEntry(unsigned row, unsigned at)
    {
        ASSERT(row && row <= program.memoRows && at <= length);
        return memo[static_cast<size_t>(row - 1) * (static_cast<size_t>(length) + 1) + at];
    }

    ALWAYS_INLINE size_t memoIndex(unsigned row, unsigned at) const
    {
        ASSERT(row && row <= program.memoRows && at <= length);
        return static_cast<size_t>(row - 1) * (static_cast<size_t>(length) + 1) + at;
    }

    // What findFailedSearch() returns for a search that is made without the table. It is not entered there either.
    static constexpr uint32_t isNotAsked = std::numeric_limits<uint32_t>::max();

    // Returns 0 if this search has not started with the current live capture bounds. Otherwise returns 1 + the turns it used before it failed, or isNotAsked.
    ALWAYS_INLINE uint32_t findFailedSearch(unsigned row, unsigned at)
    {
        size_t index = memoIndex(row, at);
        if constexpr (isFull) {
            if (unsigned liveCaptureBounds = program.aroundMemoRow[row].liveCaptureBounds) {
                MemoTableParts& parts = *memoTableParts;
                if (uint32_t entry = parts.entersCaptureKeyedRowsByPosition ? memo[index] : 0)
                    return entry;
                CaptureKeyedMemoTable& slots = parts.captureKeyedTable;
                const bool isInRest = slots.restLeft;
                if (isInRest) [[unlikely]] {
                    --slots.restLeft;
                    // Where it can still be entered by its position alone, the search has to be followed.
                    if (CaptureKeyedMemoTable::isSkippedInRest(row, at))
                        return parts.entersCaptureKeyedRowsByPosition ? 0 : isNotAsked;
                }
                uint32_t* slot = findCaptureKeyedSlot(program, slots, index, input, output, liveCaptureBounds, false);
                if (isInRest) [[unlikely]] {
                    if (slot)
                        slots.endRest();
                    else
                        slots.missesLeft = CaptureKeyedMemoTable::missesBetweenRests; // A rest is not made longer from within.
                }
                if (!slot || !slot[1])
                    return 0;
                noteReferenceRead();
                return slot[1];
            }
        }
        return memo[index];
    }

    ALWAYS_INLINE void enterSearch(unsigned row, unsigned at, uint32_t value)
    {
        size_t index = memoIndex(row, at);
        if constexpr (isFull) {
            if (unsigned liveCaptureBounds = program.aroundMemoRow[row].liveCaptureBounds) {
                // Whoever enters 0 has just found nothing.
                if (value)
                    findCaptureKeyedSlot(program, memoTableParts->captureKeyedTable, index, input, output, liveCaptureBounds, true)[1] = value;
                return;
            }
        }
        memo[index] = value;
    }

    // Every search that is open has read the reference.
    ALWAYS_INLINE void noteReferenceRead()
    {
        if (memo)
            memoTableParts->depthOfReferenceReads = static_cast<uint32_t>(top - storage);
    }

    // `frame` is the search's own, which may not have been pushed yet. Returns its extra: the turns that are left, for recordFailedSearch().
    ALWAYS_INLINE uint32_t beginSearch(const FlatOp* from, unsigned row, unsigned at, const FlatFrame* frame)
    {
        memoTableParts->depthOfReferenceReads = std::min(memoTableParts->depthOfReferenceReads, static_cast<uint32_t>(frame - storage));
        if (isSkippedByCaptures(row, at))
            return program.remainingTurns | entersByPositionAlone;
        enterSearch(row, at, !isInsideLookahead(from));
        return program.remainingTurns;
    }

    // Whether the table keyed by captures rests and leaves this search out.
    ALWAYS_INLINE bool isSkippedByCaptures(unsigned row, unsigned at) const
    {
        return mayEnterByPosition(row) && memoTableParts->captureKeyedTable.restLeft && CaptureKeyedMemoTable::isSkippedInRest(row, at);
    }

    ALWAYS_INLINE bool mayEnterByPosition(unsigned row) const { return isFull && program.aroundMemoRow[row].liveCaptureBounds && memoTableParts->entersCaptureKeyedRowsByPosition; }

    ALWAYS_INLINE bool isMemoized(const FlatOp* at) const
    {
        if constexpr (isFull)
            return memo && at->memoRow;
        return remembers && at->memoRow;
    }

    ALWAYS_INLINE bool takeTurnsOfFailedSearch(uint32_t entry)
    {
        uint32_t turns = entry - 1;
        if (!turns)
            return true;
        if (program.remainingTurns <= turns) {
            program.remainingTurns = 0;
            return false;
        }
        program.remainingTurns -= turns;
        return true;
    }

    static constexpr uint32_t dependsOnWhereTurnBegan = Enclosure<CharType>::recordsNothing;

    // Beside the turns in a frame's extra: the table keyed by captures rested when the search began.
    static constexpr uint32_t entersByPositionAlone = 1u << 31;
    static_assert(matchLimit < entersByPositionAlone);

    ALWAYS_INLINE void recordFailedSearch(unsigned row, const FlatFrame& frame)
    {
        if constexpr (isFull) {
            if (frame.extra == dependsOnWhereTurnBegan)
                return;
            uint32_t entry = 1 + ((frame.extra & ~entersByPositionAlone) - program.remainingTurns);
            if (mayEnterByPosition(row) && static_cast<uint32_t>(&frame - storage) >= memoTableParts->depthOfReferenceReads) {
                memo[memoIndex(row, frame.position)] = entry;
                return;
            }
            if (!(frame.extra & entersByPositionAlone))
                enterSearch(row, frame.position, entry);
        } else {
            if (frame.extra != dependsOnWhereTurnBegan)
                memoEntry(row, frame.position) = 1 + (frame.extra - program.remainingTurns);
        }
    }

    ALWAYS_INLINE bool isInsideLookahead(const FlatOp* at) const { return program.aroundMemoRow[at->memoRow].isInsideLookahead; }

    ALWAYS_INLINE unsigned memoRowOf(const FlatOp* at)
    {
        unsigned index = 0;
        for (unsigned loop = program.aroundMemoRow[at->memoRow].loopThatCountsTurns; loop; loop = program.loopsThatCountTurns[loop].enclosing) {
            auto& counted = program.loopsThatCountTurns[loop];
            index = index * (counted.bound + 1) + std::min<unsigned>(registers()[counted.registerIndex], counted.bound);
        }
        return at->memoRow + index;
    }

    ALWAYS_INLINE bool turnsAroundHaveTakenSomething(unsigned row) { return turnsAroundHaveTakenSomething(row, position); }

    ALWAYS_INLINE bool turnsAroundHaveTakenSomething(unsigned row, unsigned at)
    {
        for (unsigned turn = program.aroundMemoRow[row].turnThatMayTakeNothing; turn; turn = program.turnsThatMayTakeNothing[turn].enclosing) {
            if (registers()[program.turnsThatMayTakeNothing[turn].registerIndex] == at)
                return false;
        }
        return true;
    }

    // Returns 0 if the run has no run-suffix row or the table dropped those rows.
    ALWAYS_INLINE unsigned runSuffixRowOffset(const FlatOp* from) const { return memoTableParts->tracksRunSuffixes ? program.aroundMemoRow[from->memoRow].runSuffixRowOffset : 0; }

    // Returns 0 if the run has to be tried. Otherwise returns 1 + the turns used by the failed retries from this position on.
    ALWAYS_INLINE uint32_t findFailedRunSuffix(const FlatOp* from, unsigned row, unsigned at)
    {
        unsigned rowOffset = runSuffixRowOffset(from);
        return rowOffset ? memo[memoIndex(row + rowOffset, at)] : 0;
    }

    ALWAYS_INLINE void recordFailedRunSuffix(const FlatOp* from, unsigned row, unsigned lowest, unsigned highest)
    {
        if (unsigned rowOffset = runSuffixRowOffset(from))
            Yarr::recordFailedRunSuffix(program, *from, registers(), memo + memoIndex(row, 0), memo + memoIndex(row + rowOffset, 0), lowest, highest);
    }

    // Marking a shorter run costs more than scanning it again.
    static constexpr unsigned minTrackedRunLength = 8;

    // The top frame belongs to the run.
    ALWAYS_INLINE Step failMemoizedGreedyRun(const FlatOp* from, unsigned row)
    {
        unsigned least = top[-1].limit;
        bool mayBeLongEnough = length - from->needed - least >= minTrackedRunLength
            && (input[least + minTrackedRunLength - 1] > 0xff || Yarr::contains(characterSets[from->set], wideRanges, static_cast<Latin1Character>(input[least + minTrackedRunLength - 1])));
        if (unsigned rowOffset = mayBeLongEnough ? runSuffixRowOffset(from) : 0)
            recordFailedGreedyRunSuffix(program, *from, registers(), memo + memoIndex(row, 0), memo + memoIndex(row + rowOffset, 0), input, length, least);
        --top;
        return Step::Failed;
    }

    // The top frame belongs to the run, which has reached position.
    ALWAYS_INLINE Step failMemoizedLazyRun(const FlatOp* from, unsigned row)
    {
        unsigned extension = top[-1].limit - from->target;
        if (extension >= minTrackedRunLength)
            recordFailedRunSuffix(from, row, position - extension, position);
        --top;
        return Step::Failed;
    }

    ALWAYS_INLINE Step pushChoice(uint32_t limit)
    {
        if constexpr (isFull) {
            if (isMemoized(op)) [[unlikely]] {
                if (!turnsAroundHaveTakenSomething(op->memoRow)) {
                    push(position, limit, dependsOnWhereTurnBegan);
                    return Step::Next;
                }
                unsigned row = memoRowOf(op);
                if (uint32_t entry = findFailedSearch(row, position)) {
                    if (entry == isNotAsked) [[unlikely]] {
                        push(position, limit, dependsOnWhereTurnBegan);
                        return Step::Next;
                    }
                    return takeTurnsOfFailedSearch(entry) ? Step::Failed : Step::HitLimit;
                }
                push(position, limit, beginSearch(op, row, position, top));
                return Step::Next;
            }
            push(position, limit, 0);
            return Step::Next;
        } else {
            if (isMemoized(op)) [[unlikely]] {
                if (!turnsAroundHaveTakenSomething(op->memoRow)) {
                    push(position, limit, dependsOnWhereTurnBegan);
                    return Step::Next;
                }
                uint32_t& entry = memoEntry(memoRowOf(op), position);
                if (entry)
                    return takeTurnsOfFailedSearch(entry) ? Step::Failed : Step::HitLimit;
                entry = !isInsideLookahead(op);
                push(position, limit, program.remainingTurns);
                return Step::Next;
            }
            push(position, limit, 0);
            return Step::Next;
        }
    }

    // The last alternative is about to begin. A program that counts turns has to hear when that has failed too, and so has a search that may turn out to depend on its position alone.
    ALWAYS_INLINE void popChoice(const FlatOp* from)
    {
        if (isMemoized(from) && top[-1].extra != dependsOnWhereTurnBegan && (program.countsTurns || isInsideLookahead(from) || mayEnterByPosition(from->memoRow))) [[unlikely]] {
            top[-1].op = offsetOf(ops + program.recordFailureOp);
            top[-1].limit = memoRowOf(from);
            return;
        }
        --top;
    }

    ALWAYS_INLINE uint32_t* registers() { return reinterpret_cast<uint32_t*>(storage); }
    ALWAYS_INLINE uint32_t offsetOf(const FlatOp* at) const { return static_cast<uint32_t>(reinterpret_cast<const char*>(at) - reinterpret_cast<const char*>(ops)); }
    ALWAYS_INLINE const FlatOp* opOf(const FlatFrame& frame) const { return reinterpret_cast<const FlatOp*>(reinterpret_cast<const char*>(ops) + frame.op); }

    ALWAYS_INLINE bool contains(const CharacterSetBits& set, CharType character) const
    {
        if constexpr (sizeof(CharType) > 1) {
            if (character > 0xff) [[unlikely]] {
                if (U16_IS_SURROGATE(character)) [[unlikely]] {
                    enclosure.hasMetSurrogate = true;
                    // The match is given up, so a run has no reason to go on.
                    if (!isFull && program.decodesSurrogatePairs)
                        return false;
                }
                return enclosure.neighbors.contains(wideRanges, set, character);
            }
        }
        return Yarr::contains(set, wideRanges, static_cast<Latin1Character>(character));
    }

    ALWAYS_INLINE char32_t characterAt(unsigned at) const
    {
        char32_t unit = input[at];
        if constexpr (isFull && sizeof(CharType) > 1) {
            if (U16_IS_SURROGATE(unit) && program.decodesSurrogatePairs) [[unlikely]]
                return characterAtSurrogate(input, length, at);
        }
        return unit;
    }

    ALWAYS_INLINE bool isInsidePair(unsigned at) const { return isFull && sizeof(CharType) > 1 && at < length && characterAt(at) == noCharacter; }

    // How many units the character at `at`, which is before `end`, takes. 0: it is not in the set, or ends behind `end`.
    ALWAYS_INLINE unsigned widthOfMember(const CharacterSetBits& set, unsigned at, unsigned end) const
    {
        if constexpr (!isFull)
            return contains(set, input[at]);
        if constexpr (sizeof(CharType) > 1) {
            if (input[at] > 0xff) [[unlikely]] {
                char32_t character = input[at];
                unsigned width = 1;
                if (U16_IS_SURROGATE(character) && program.decodesSurrogatePairs) [[unlikely]] {
                    character = characterAt(at);
                    width = U16_LENGTH(character);
                    if (character == noCharacter || width > end - at)
                        return 0;
                }
                return enclosure.neighbors.contains(wideRanges, set, character) ? width : 0;
            }
        }
        return Yarr::contains(set, wideRanges, static_cast<Latin1Character>(input[at]));
    }

    ALWAYS_INLINE void advance(unsigned width) { position += isFull ? width : 1; }

    // How many units the character in front of `at`, which is not 0, takes.
    ALWAYS_INLINE unsigned widthBefore(unsigned at) const
    {
        if constexpr (isFull && sizeof(CharType) > 1) {
            if (U16_IS_TRAIL(input[at - 1]) && program.decodesSurrogatePairs && at > 1 && U16_IS_LEAD(input[at - 2])) [[unlikely]]
                return 2;
        }
        return 1;
    }

    ALWAYS_INLINE bool contains(const FirstSetBits& set, CharType character) const { return isInFirstSet(set, character); }

    ALWAYS_INLINE void setFrames(std::span<FlatFrame> frames, size_t used)
    {
        storage = frames.data();
        storageEnd = frames.data() + frames.size();
        bottom = storage + framesOfRegisters;
        top = storage + used;
    }

    ALWAYS_INLINE bool growFrames(FrameStorage& frameStorage)
    {
        size_t used = top - storage;
        if (!frameStorage.grow(used, framesNeeded))
            return false;
        setFrames(frameStorage.frames(), used);
        return true;
    }

    ALWAYS_INLINE bool tryReserveFrames(size_t count)
    {
        if (static_cast<size_t>(storageEnd - top) < count) [[unlikely]] {
            framesNeeded = count;
            return false;
        }
        return true;
    }

    ALWAYS_INLINE void push(uint32_t savedPosition, uint32_t limit, uint32_t extra)
    {
        *top++ = FlatFrame { offsetOf(op), savedPosition, limit, extra };
    }

    ALWAYS_INLINE Step jumpTo(uint32_t index)
    {
        op = ops + index;
        return Step::Jumped;
    }

    ALWAYS_INLINE Step jumpIf(bool condition) { return condition ? jumpTo(op->target) : Step::Next; }
    static ALWAYS_INLINE Step nextIf(bool condition) { return condition ? Step::Next : Step::Failed; }

    ALWAYS_INLINE bool findNextStart()
    {
        if (program.startScan == FlatStartScan::None)
            return true;
        matchStart = findStartOfMatch(program, input, length, matchStart, enclosure.startSearch);
        return matchStart <= length;
    }

    ALWAYS_INLINE bool beginAttempt()
    {
        if constexpr (isFull) {
            if (!findNextStart())
                return false;
            position = matchStart;
            op = ops;
            top = bottom;
            return true;
        } else {
            if (!findNextStart())
                return false;
            if constexpr (sizeof(CharType) > 1) {
                enclosure.hasMetSurrogate |= matchStart < length && U16_IS_SURROGATE(input[matchStart]);
                if (enclosure.hasMetSurrogate && program.decodesSurrogatePairs)
                    return false;
            }
            position = matchStart;
            op = ops;
            top = bottom;
            return true;
        }
    }

    ALWAYS_INLINE Step consumeIf(bool condition, unsigned count)
    {
        if (!condition)
            return Step::Failed;
        position += count;
        return Step::Next;
    }

    ALWAYS_INLINE Step runCharacter() { return consumeIf(position < length && input[position] == op->argument, 1); }

    ALWAYS_INLINE Step runSet()
    {
        if constexpr (!isFull)
            return consumeIf(position < length && contains(characterSets[op->set], input[position]), 1);
        unsigned width = position < length ? widthOfMember(characterSets[op->set], position, length) : 0;
        return consumeIf(width && hasNeededBehind(position + width), width);
    }

    ALWAYS_INLINE Step runText()
    {
        unsigned count = op->target;
        unsigned available = length - position;
        return consumeIf(available >= count && textMatches(input + position, program.text.span().data() + op->argument, count, available), count);
    }

    ALWAYS_INLINE Step runCasedText()
    {
        unsigned count = op->target;
        unsigned available = length - position;
        return consumeIf(available >= count && casedTextMatches(input + position, program.text.span().data() + op->argument, count, available), count);
    }

    ALWAYS_INLINE Step runWideText()
    {
        unsigned count = op->target;
        if (sizeof(CharType) == 1 || length - position < count)
            return Step::Failed;
        const char16_t* expected = program.wideText.span().data() + op->argument;
        for (unsigned i = 0; i < count; ++i) {
            if (input[position + i] != expected[i])
                return Step::Failed;
        }
        position += count;
        return Step::Next;
    }

    // FlatProgramForm::CountsTurns: a surrogate pair has taken a unit more than was tested for. As Interpreter::InputStream::readChecked().
    ALWAYS_INLINE bool hasNeededBehind(unsigned at) const { return !isFull || length - at >= op->needed; }

    // The caller has tested for as many units.
    ALWAYS_INLINE bool consumeMembers(const CharacterSetBits& set, unsigned count)
    {
        if constexpr (isFull) {
            unsigned at = position;
            for (unsigned i = 0; i < count; ++i) {
                unsigned width = at < length ? widthOfMember(set, at, length) : 0;
                if (!width)
                    return false;
                at += width;
            }
            position = at;
            return true;
        } else {
            for (unsigned i = 0; i < count; ++i) {
                if (!contains(set, input[position + i]))
                    return false;
            }
            position += count;
            return true;
        }
    }

    ALWAYS_INLINE Step runSetCount() { return nextIf(length - position >= op->argument && consumeMembers(characterSets[op->set], op->argument) && hasNeededBehind(position)); }

    // A search that comes into the same long run again does not walk it again.
    ALWAYS_INLINE void consumeMembersUpTo(unsigned end)
    {
        const CharacterSetBits& set = characterSets[op->set];
        // The loops stand here and are no functions of their own: one that is called takes the machine's address. See FrameStorage.
        if constexpr (!remembers) {
            while (position < end && contains(set, input[position]))
                ++position;
            return;
        }
        if (isFull && !memo) {
            while (position < end) {
                unsigned width = widthOfMember(set, position, end);
                if (!width)
                    break;
                position += width;
            }
            return;
        }
        constexpr unsigned leastLengthToKnow = 32;
        KnownRun& known = memoTableParts->knownRuns[op->set];
        const unsigned begin = position;
        for (;;) {
            // An attempt may begin inside a surrogate pair.
            if (position >= known.begin && position < known.end && !(isFull && isInsidePair(position))) {
                position = std::min(known.end, end);
                if constexpr (isFull)
                    position -= isInsidePair(position);
            }
            unsigned stop = position < known.begin ? std::min(known.begin, end) : end;
            unsigned width = 1;
            while (position < stop && (width = widthOfRunMember(set, end)))
                position += width;
            if (!width || position >= end)
                break;
        }
        if (begin <= known.end && position >= known.begin) {
            known.begin = std::min(known.begin, begin);
            known.end = std::max(known.end, position);
        } else if (position - begin >= leastLengthToKnow)
            known = { begin, position };
    }

    ALWAYS_INLINE unsigned widthOfRunMember(const CharacterSetBits& set, unsigned end)
    {
        if constexpr (isFull)
            return widthOfMember(set, position, end);
        return contains(set, input[position]);
    }

    ALWAYS_INLINE std::optional<unsigned> consumeGreedyRun()
    {
        if constexpr (isFull) {
            unsigned available = length - position;
            if (available < op->needed)
                return std::nullopt;
            available -= op->needed;
            return consumeRun(position + available, op->target, op->argument);
        } else {
            unsigned available = length - position;
            if (available < op->needed)
                return std::nullopt;
            available -= op->needed;
            unsigned end = available > op->argument ? position + op->argument : position + available;
            unsigned begin = position;
            consumeMembersUpTo(end);
            if (position - begin < op->target)
                return std::nullopt;
            return begin + op->target;
        }
    }

    // Takes as many members as it can, up to `most`, that end at `end` or before. Answers where it stood behind the first `least`, or nothing where there are fewer.
    ALWAYS_INLINE std::optional<unsigned> consumeRun(unsigned end, unsigned least, unsigned most)
    {
        unsigned begin = position;
        if (!program.decodesSurrogatePairs) [[likely]] {
            consumeMembersUpTo(end - begin > most ? begin + most : end);
            if (position - begin < least)
                return std::nullopt;
            return begin + least;
        }
        // As many characters are no longer as many units.
        if (end - begin < least || !consumeMembers(characterSets[op->set], least) || position > end)
            return std::nullopt;
        unsigned behindLeast = position;
        if (most == quantifyInfinite)
            consumeMembersUpTo(end);
        else {
            for (unsigned taken = least; taken < most && position < end; ++taken) {
                unsigned width = widthOfMember(characterSets[op->set], position, end);
                if (!width)
                    break;
                position += width;
            }
        }
        return behindLeast;
    }

    ALWAYS_INLINE Step runGreedyRun()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        std::optional<unsigned> least = consumeGreedyRun();
        if (!least)
            return Step::Failed;
        if (isMemoized(op)) [[unlikely]]
            return beginMemoizedGreedyRun<false>(*least);
        if (position > *least)
            push(position, *least, 0);
        return Step::Next;
    }

    template<bool knowsFollowingCharacters>
    ALWAYS_INLINE Step beginMemoizedGreedyRun(unsigned least)
    {
        if (unsigned rowOffset = position - least >= minTrackedRunLength ? runSuffixRowOffset(op) : 0) {
            // Marked positions always extend to the end of the stretch, so start below the lowest one.
            const uint32_t* failedSuffixes = memo + memoIndex(memoRowOf(op) + rowOffset, 0);
            unsigned low = least + !turnsAroundHaveTakenSomething(op->memoRow, least);
            if (low <= position && failedSuffixes[position]) {
                unsigned high = position;
                while (low < high) {
                    unsigned middle = low + (high - low) / 2;
                    if (failedSuffixes[middle])
                        high = middle;
                    else
                        low = middle + 1;
                }
                if (!takeTurnsOfFailedSearch(failedSuffixes[high]))
                    return Step::HitLimit;
                if (high == least)
                    return Step::Failed;
                position = high - 1;
            }
        }
        push(position, least, 0);
        return goOnFromGreedyRun<knowsFollowingCharacters>(op);
    }

    ALWAYS_INLINE bool passPlacesSince(unsigned begin)
    {
        unsigned count = begin > position ? begin - position : position - begin;
        if (count > memoTableParts->placesLeftToPass) [[unlikely]]
            return false;
        memoTableParts->placesLeftToPass -= count;
        return true;
    }

    // The top frame is the run's. Goes down from position to the first place that the search has not gone on from before.
    template<bool knowsFollowingCharacters>
    ALWAYS_INLINE Step goOnFromGreedyRun(const FlatOp* from)
    {
        if constexpr (isFull) {
            FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            unsigned begin = position;
            for (;; position -= widthBefore(position)) {
                if (!knowsFollowingCharacters || (position == length ? firstSets[from->firstSet].atEnd : contains(firstSets[from->firstSet], input[position]))) {
                    if (!turnsAroundHaveTakenSomething(from->memoRow)) {
                        frame.extra = dependsOnWhereTurnBegan;
                        break;
                    }
                    uint32_t entry = findFailedSearch(row, position);
                    if (!entry) {
                        frame.extra = beginSearch(from, row, position, &frame);
                        break;
                    }
                    if (entry == isNotAsked) [[unlikely]] {
                        frame.extra = dependsOnWhereTurnBegan;
                        break;
                    }
                    if (!takeTurnsOfFailedSearch(entry))
                        return Step::HitLimit;
                }
                if (position == frame.limit)
                    return passPlacesSince(begin) ? failMemoizedGreedyRun(from, row) : Step::HitLimit;
            }
            if (!passPlacesSince(begin))
                return Step::HitLimit;
            frame.position = position;
            op = from;
            return Step::Next;
        } else {
            FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            unsigned begin = position;
            for (;; --position) {
                if (!knowsFollowingCharacters || (position == length ? firstSets[from->firstSet].atEnd : contains(firstSets[from->firstSet], input[position]))) {
                    if (!turnsAroundHaveTakenSomething(from->memoRow)) {
                        frame.extra = dependsOnWhereTurnBegan;
                        break;
                    }
                    uint32_t& entry = memoEntry(row, position);
                    if (!entry) {
                        entry = !isInsideLookahead(from);
                        frame.extra = program.remainingTurns;
                        break;
                    }
                    if (!takeTurnsOfFailedSearch(entry))
                        return Step::HitLimit;
                }
                if (position == frame.limit)
                    return passPlacesSince(begin) ? failMemoizedGreedyRun(from, row) : Step::HitLimit;
            }
            if (!passPlacesSince(begin))
                return Step::HitLimit;
            frame.position = position;
            op = from;
            return Step::Next;
        }
    }

    template<bool knowsFollowingCharacters>
    ALWAYS_INLINE Step resumeMemoizedGreedyRun(const FlatOp* from)
    {
        if constexpr (isFull) {
            const FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            recordFailedSearch(row, frame);
            if (frame.position == frame.limit)
                return failMemoizedGreedyRun(from, row);
            position = frame.position - widthBefore(frame.position);
            return goOnFromGreedyRun<knowsFollowingCharacters>(from);
        } else {
            const FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            recordFailedSearch(row, frame);
            if (frame.position == frame.limit)
                return failMemoizedGreedyRun(from, row);
            position = frame.position - 1;
            return goOnFromGreedyRun<knowsFollowingCharacters>(from);
        }
    }

    // Takes one more character into a lazy run that has taken `taken`, if it ends at `end` or before.
    ALWAYS_INLINE bool extendLazyRun(const FlatOp* from, unsigned taken, unsigned end)
    {
        unsigned width = taken != from->argument && position < end ? widthOfMember(characterSets[from->set], position, end) : 0;
        if (!width)
            return false;
        advance(width);
        return true;
    }

    // The top frame is the run's: its limit is how many characters the run has taken up to position.
    template<bool knowsFollowingCharacters>
    ALWAYS_INLINE Step goOnFromLazyRun(const FlatOp* from)
    {
        if constexpr (isFull) {
            FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            unsigned begin = position;
            for (;;) {
                if (!knowsFollowingCharacters || position == length || contains(firstSets[from->firstSet], input[position])) {
                    if (!turnsAroundHaveTakenSomething(from->memoRow)) {
                        frame.extra = dependsOnWhereTurnBegan;
                        break;
                    }
                    if (uint32_t rest = findFailedRunSuffix(from, row, position))
                        return takeTurnsOfFailedSearch(rest) ? failMemoizedLazyRun(from, row) : Step::HitLimit;
                    uint32_t entry = findFailedSearch(row, position);
                    if (!entry) {
                        frame.extra = beginSearch(from, row, position, &frame);
                        break;
                    }
                    if (entry == isNotAsked) [[unlikely]] {
                        frame.extra = dependsOnWhereTurnBegan;
                        break;
                    }
                    if (!takeTurnsOfFailedSearch(entry))
                        return Step::HitLimit;
                }
                if (!extendLazyRun(from, frame.limit, length - from->needed))
                    return passPlacesSince(begin) ? failMemoizedLazyRun(from, row) : Step::HitLimit;
                ++frame.limit;
            }
            if (!passPlacesSince(begin))
                return Step::HitLimit;
            frame.position = position;
            op = from;
            return Step::Next;
        } else {
            FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            unsigned begin = position;
            for (;;) {
                if (!knowsFollowingCharacters || position == length || contains(firstSets[from->firstSet], input[position])) {
                    if (!turnsAroundHaveTakenSomething(from->memoRow)) {
                        frame.extra = dependsOnWhereTurnBegan;
                        break;
                    }
                    if (uint32_t rest = findFailedRunSuffix(from, row, position))
                        return takeTurnsOfFailedSearch(rest) ? failMemoizedLazyRun(from, row) : Step::HitLimit;
                    uint32_t& entry = memoEntry(row, position);
                    if (!entry) {
                        entry = !isInsideLookahead(from);
                        frame.extra = program.remainingTurns;
                        break;
                    }
                    if (!takeTurnsOfFailedSearch(entry))
                        return Step::HitLimit;
                }
                if (frame.limit == from->argument || position >= length - from->needed || !contains(characterSets[from->set], input[position]))
                    return passPlacesSince(begin) ? failMemoizedLazyRun(from, row) : Step::HitLimit;
                ++frame.limit;
                ++position;
            }
            if (!passPlacesSince(begin))
                return Step::HitLimit;
            frame.position = position;
            op = from;
            return Step::Next;
        }
    }

    template<bool knowsFollowingCharacters>
    ALWAYS_INLINE Step resumeMemoizedLazyRun(const FlatOp* from)
    {
        if constexpr (isFull) {
            FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            recordFailedSearch(row, frame);
            position = frame.position;
            if (!extendLazyRun(from, frame.limit, length - from->needed))
                return failMemoizedLazyRun(from, row);
            ++frame.limit;
            return goOnFromLazyRun<knowsFollowingCharacters>(from);
        } else {
            FlatFrame& frame = top[-1];
            unsigned row = memoRowOf(from);
            recordFailedSearch(row, frame);
            position = frame.position;
            if (frame.limit == from->argument || position >= length - from->needed || !contains(characterSets[from->set], input[position]))
                return failMemoizedLazyRun(from, row);
            ++frame.limit;
            ++position;
            return goOnFromLazyRun<knowsFollowingCharacters>(from);
        }
    }

    ALWAYS_INLINE Step runGreedyRunBeforeKnownCharacters()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        std::optional<unsigned> least = consumeGreedyRun();
        if (!least)
            return Step::Failed;
        if (isMemoized(op)) [[unlikely]]
            return beginMemoizedGreedyRun<true>(*least);
        const FirstSetBits& following = firstSets[op->firstSet];
        while (position > *least && !(position == length ? following.atEnd : contains(following, input[position])))
            --position;
        if (position > *least)
            push(position, *least, 0);
        return Step::Next;
    }

    ALWAYS_INLINE bool consumeLazyRunMinimum()
    {
        if constexpr (isFull) {
            unsigned available = length - position;
            return available >= op->needed && available - op->needed >= op->target && consumeMembers(characterSets[op->set], op->target) && hasNeededBehind(position);
        } else {
            unsigned available = length - position;
            return available >= op->needed && available - op->needed >= op->target && consumeMembers(characterSets[op->set], op->target);
        }
    }

    ALWAYS_INLINE Step runLazyRun()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        if (!consumeLazyRunMinimum())
            return Step::Failed;
        push(position, op->target, length - op->needed);
        if (isMemoized(op)) [[unlikely]]
            return goOnFromLazyRun<false>(op);
        return Step::Next;
    }

    ALWAYS_INLINE Step runLazyRunBeforeKnownCharacters()
    {
        if constexpr (isFull) {
            if (!tryReserveFrames(1))
                return Step::NeedsFrames;
            if (!consumeLazyRunMinimum())
                return Step::Failed;
            if (isMemoized(op)) [[unlikely]] {
                // goOnFromLazyRun() only checks positions where the continuation can begin.
                if (uint32_t rest = findFailedRunSuffix(op, memoRowOf(op), position); rest && turnsAroundHaveTakenSomething(op->memoRow))
                    return takeTurnsOfFailedSearch(rest) ? Step::Failed : Step::HitLimit;
                push(position, op->target, 0);
                return goOnFromLazyRun<true>(op);
            }
            const FirstSetBits& following = firstSets[op->firstSet];
            unsigned taken = op->target;
            if (!program.decodesSurrogatePairs) {
                const CharacterSetBits& set = characterSets[op->set];
                unsigned begin = position;
                unsigned limit = length - op->needed;
                if (op->argument - op->target < limit - position)
                    limit = position + (op->argument - op->target);
                while (position < length && !contains(following, input[position])) {
                    if (position >= limit || !contains(set, input[position]))
                        return Step::Failed;
                    ++position;
                }
                taken += position - begin;
            } else {
                for (; position < length && !contains(following, input[position]); ++taken) {
                    if (!extendLazyRun(op, taken, length - op->needed))
                        return Step::Failed;
                }
            }
            push(position, taken, length - op->needed);
            return Step::Next;
        } else {
            if (!tryReserveFrames(1))
                return Step::NeedsFrames;
            if (!consumeLazyRunMinimum())
                return Step::Failed;
            if (isMemoized(op)) [[unlikely]] {
                // goOnFromLazyRun() only checks positions where the continuation can begin.
                if (uint32_t rest = findFailedRunSuffix(op, memoRowOf(op), position); rest && turnsAroundHaveTakenSomething(op->memoRow))
                    return takeTurnsOfFailedSearch(rest) ? Step::Failed : Step::HitLimit;
                push(position, op->target, 0);
                return goOnFromLazyRun<true>(op);
            }
            const CharacterSetBits& set = characterSets[op->set];
            const FirstSetBits& following = firstSets[op->firstSet];
            unsigned begin = position;
            unsigned limit = length - op->needed;
            if (op->argument - op->target < limit - position)
                limit = position + (op->argument - op->target);
            while (position < length && !contains(following, input[position])) {
                if (position >= limit || !contains(set, input[position]))
                    return Step::Failed;
                ++position;
            }
            push(position, op->target + (position - begin), length - op->needed);
            return Step::Next;
        }
    }

    ALWAYS_INLINE Step runPossessiveRun()
    {
        if constexpr (isFull) {
            return nextIf(!!consumeRun(length, op->target, op->argument));
        } else {
            unsigned end = length - position > op->argument ? position + op->argument : length;
            unsigned begin = position;
            consumeMembersUpTo(end);
            return nextIf(position - begin >= op->target);
        }
    }

    ALWAYS_INLINE Step runUnguardedRun()
    {
        if (enclosure.unguardedRunEnds) [[unlikely]] {
            position = enclosure.unguardedRunEnds->find(program, op->set, input, length, position);
            return Step::Next;
        }
        unsigned begin = position;
        consumeMembersUpTo(length);
        if (position - begin >= UnguardedRunEnds::leastLengthWorthKeeping)
            enclosure.didWalkLongUnguardedRun(program, begin, position);
        return Step::Next;
    }

    ALWAYS_INLINE std::optional<unsigned> consumeCapturedRun()
    {
        if constexpr (isFull) {
            unsigned begin = position;
            if (!consumeRun(length, op->target, quantifyInfinite))
                return std::nullopt;
            return begin;
        } else {
            unsigned begin = position;
            consumeMembersUpTo(length);
            if (position - begin < op->target)
                return std::nullopt;
            return begin;
        }
    }

    ALWAYS_INLINE Step runCapturedRun()
    {
        std::optional<unsigned> begin = consumeCapturedRun();
        if (!begin)
            return Step::Failed;
        output[op->argument] = *begin;
        output[op->argument + 1] = position;
        return Step::Next;
    }

    ALWAYS_INLINE Step runChoice()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        return pushChoice(0);
    }

    ALWAYS_INLINE Step runGreedyLoopChoice()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        Step step = pushChoice(registers()[op->registerIndex]);
        if (step == Step::Next)
            registers()[op->registerIndex] = position;
        return step;
    }

    ALWAYS_INLINE bool canBeginHere(const FirstSetBits& first) const
    {
        if (position >= length)
            return first.atEnd;
        if (sizeof(CharType) > 1 && input[position] > 255)
            return true;
        return contains(first, input[position]);
    }

    ALWAYS_INLINE Step runChoiceByFirst()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        if (!canBeginHere(firstSets[op->firstSet]))
            return jumpTo(op->target);
        if (canBeginHere(firstSets[op->laterFirstSet]))
            return pushChoice(0);
        return Step::Next;
    }

    ALWAYS_INLINE Step runChoiceByTable()
    {
        uint32_t entry = FlatProgram::thisAndLaterAlternativesBeginHere;
        if (position >= length)
            entry = dispatchEntries[op->argument + dispatchClasses[op->needed + 256]];
        else if (sizeof(CharType) == 1 || input[position] <= 255)
            entry = dispatchEntries[op->argument + dispatchClasses[op->needed + static_cast<unsigned>(input[position])]];
        if (entry == FlatProgram::onlyThisAlternativeBeginsHere)
            return Step::Next;
        if (entry == FlatProgram::thisAndLaterAlternativesBeginHere) {
            if (!tryReserveFrames(1))
                return Step::NeedsFrames;
            return pushChoice(0);
        }
        if (entry == FlatProgram::noAlternativeBeginsHere)
            return Step::Failed;
        return jumpTo(entry - FlatProgram::firstDispatchTarget);
    }

    ALWAYS_INLINE Step runJump() { return jumpTo(op->target); }
    ALWAYS_INLINE Step runJumpIfBelow() { return jumpIf(registers()[op->registerIndex] < op->argument); }
    ALWAYS_INLINE Step runJumpIfNotBelow() { return jumpIf(registers()[op->registerIndex] >= op->argument); }
    ALWAYS_INLINE Step runNeedsInputElseJump() { return jumpIf(length - position < op->needed); }

    ALWAYS_INLINE Step runCaptureStart()
    {
        output[op->argument] = position;
        return Step::Next;
    }

    ALWAYS_INLINE Step runCaptureEnd() { return runCaptureStart(); }

    ALWAYS_INLINE Step runCaptureEmpty()
    {
        output[op->argument] = position;
        output[op->argument + 1] = position;
        return Step::Next;
    }

    ALWAYS_INLINE Step runClearCaptures()
    {
        for (unsigned i = op->argument << 1, end = (op->target << 1) + 2; i < end; ++i)
            output[i] = offsetNoMatch;
        return Step::Next;
    }

    ALWAYS_INLINE Step runSavePosition()
    {
        registers()[op->registerIndex] = position;
        return Step::Next;
    }

    ALWAYS_INLINE Step runSetRegister()
    {
        registers()[op->registerIndex] = op->argument;
        return Step::Next;
    }

    ALWAYS_INLINE Step runIncrement()
    {
        ++registers()[op->registerIndex];
        return Step::Next;
    }

    ALWAYS_INLINE bool isAtWordBoundary() const
    {
        const CharacterSetBits& set = characterSets[op->set];
        bool before = position && contains(set, input[position - 1]);
        bool after = position < length && contains(set, input[position]);
        return before != after;
    }

    ALWAYS_INLINE Step runFailIfEmpty() { return nextIf(registers()[op->registerIndex] != position); }
    ALWAYS_INLINE Step runNeedsInput() { return nextIf(length - position >= op->needed); }
    ALWAYS_INLINE Step runInputStart() { return nextIf(!position); }

    ALWAYS_INLINE Step runStepBack()
    {
        if constexpr (isFull) {
            if (position < op->argument)
                return Step::Failed;
            position -= op->argument;
            return Step::Next;
        } else {
            if (position < op->argument)
                return Step::Failed;
            if constexpr (sizeof(CharType) > 1) {
                // The step is in characters: see FlatProgram::decodesSurrogatePairs.
                for (unsigned i = 1; i <= op->argument; ++i)
                    enclosure.hasMetSurrogate |= U16_IS_SURROGATE(input[position - i]);
            }
            position -= op->argument;
            return Step::Next;
        }
    }
    ALWAYS_INLINE Step runLineStart() { return nextIf(!position || contains(characterSets[op->set], input[position - 1])); }
    ALWAYS_INLINE Step runInputEnd() { return nextIf(position == length); }
    ALWAYS_INLINE Step runLineEnd() { return nextIf(position == length || contains(characterSets[op->set], input[position])); }
    ALWAYS_INLINE Step runWordBoundary() { return nextIf(isAtWordBoundary()); }
    ALWAYS_INLINE Step runNotWordBoundary() { return nextIf(!isAtWordBoundary()); }

    ALWAYS_INLINE Step runMatch()
    {
        output[0] = matchStart;
        output[1] = position;
        return Step::Matched;
    }

    ALWAYS_INLINE Step runDotStarEnclosure() { return Step::AtEnclosure; }

    ALWAYS_INLINE Step runLoggedCaptureStart()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        if (top != bottom)
            push(output[op->argument], 0, 0);
        output[op->argument] = position;
        return Step::Next;
    }

    ALWAYS_INLINE Step runLoggedCaptureEnd() { return runLoggedCaptureStart(); }

    ALWAYS_INLINE Step runLoggedCaptureEmpty()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        if (top != bottom)
            push(op->argument >> 1, output[op->argument], output[op->argument + 1]);
        output[op->argument] = position;
        output[op->argument + 1] = position;
        return Step::Next;
    }

    ALWAYS_INLINE Step runLoggedCapturedRun()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        std::optional<unsigned> begin = consumeCapturedRun();
        if (!begin)
            return Step::Failed;
        if (top != bottom)
            push(op->argument >> 1, output[op->argument], output[op->argument + 1]);
        output[op->argument] = *begin;
        output[op->argument + 1] = position;
        return Step::Next;
    }

    ALWAYS_INLINE Step runLoggedClearCaptures()
    {
        if (!tryReserveFrames(op->target - op->argument + 1))
            return Step::NeedsFrames;
        for (unsigned i = op->argument; i <= op->target; ++i) {
            if (output[i << 1] == offsetNoMatch && output[(i << 1) + 1] == offsetNoMatch)
                continue;
            if (top != bottom)
                push(i, output[i << 1], output[(i << 1) + 1]);
            output[i << 1] = offsetNoMatch;
            output[(i << 1) + 1] = offsetNoMatch;
        }
        return Step::Next;
    }

    ALWAYS_INLINE Step logAndSetRegister(uint32_t value)
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        if (top != bottom)
            push(registers()[op->registerIndex], 0, 0);
        registers()[op->registerIndex] = value;
        return Step::Next;
    }

    ALWAYS_INLINE Step runLoggedSavePosition() { return logAndSetRegister(position); }
    ALWAYS_INLINE Step runLoggedSetRegister() { return logAndSetRegister(op->argument); }
    ALWAYS_INLINE Step runLoggedIncrement() { return logAndSetRegister(registers()[op->registerIndex] + 1); }

    ALWAYS_INLINE Step runLoopBack()
    {
        if (!--remainingSteps) [[unlikely]]
            return Step::HitLimit;
        return jumpTo(op->target);
    }

    ALWAYS_INLINE Step runCountTurn()
    {
        ASSERT(goesOnBehindLimit(program, enclosure.steps));
        return --program.remainingTurns ? Step::Next : Step::HitLimit;
    }

    ALWAYS_INLINE Step runLoopBackUnlessEmpty()
    {
        if (registers()[op->registerIndex] == position)
            return nextIf(op->argument);
        return runLoopBack();
    }

    ALWAYS_INLINE Step runLookaheadBegin()
    {
        registers()[op->registerIndex] = position;
        registers()[op->argument] = static_cast<uint32_t>(top - bottom);
        return Step::Next;
    }

    ALWAYS_INLINE Step runLookaheadEnd()
    {
        position = registers()[op->registerIndex];
        top = bottom + registers()[op->argument];
        return Step::Next;
    }

    ALWAYS_INLINE Step runLookaheadEndKeepingCaptures()
    {
        position = registers()[op->registerIndex];
        FlatFrame* newTop = bottom + registers()[op->argument];
        for (FlatFrame* frame = newTop; frame < top; ++frame) {
            if (restoresCapture(opOf(*frame)->kind))
                *newTop++ = *frame;
        }
        top = newTop;
        return Step::Next;
    }

    ALWAYS_INLINE Step runNegativeLookaheadBegin()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        registers()[op->argument] = static_cast<uint32_t>(top - bottom);
        push(position, 0, 0);
        return Step::Next;
    }

    ALWAYS_INLINE Step runNegativeLookaheadEnd()
    {
        FlatFrame* base = bottom + registers()[op->argument];
        while (top > base) {
            --top;
            undo(*opOf(*top), *top);
        }
        return Step::Failed;
    }

    template<bool ignoresCase>
    ALWAYS_INLINE Step consumeCapturedText()
    {
        if constexpr (isFull) {
            noteReferenceRead();
            unsigned begin = output[op->argument];
            unsigned end = output[op->argument + 1];
            if (begin == offsetNoMatch || end == offsetNoMatch)
                return Step::Next;
            unsigned count = end - begin;
            if (length - position < count)
                return Step::Failed;
            for (unsigned i = 0; i < count; ++i) {
                char32_t expected = characterAt(begin + i);
                char32_t actual = characterAt(position + i);
                if (expected == noCharacter || actual == noCharacter || (ignoresCase ? !areEqualIgnoringCase(expected, actual, op->target) : expected != actual))
                    return Step::Failed;
                i += U16_LENGTH(expected) - 1;
            }
            position += count;
            return Step::Next;
        } else {
            unsigned begin = output[op->argument];
            unsigned end = output[op->argument + 1];
            if (begin == offsetNoMatch || end == offsetNoMatch)
                return Step::Next;
            unsigned count = end - begin;
            if (length - position < count)
                return Step::Failed;
            for (unsigned i = 0; i < count; ++i) {
                if (ignoresCase ? !areEqualIgnoringCase(input[begin + i], input[position + i], op->target) : input[begin + i] != input[position + i])
                    return Step::Failed;
            }
            position += count;
            return Step::Next;
        }
    }

    ALWAYS_INLINE Step runBackReference() { return consumeCapturedText<false>(); }
    ALWAYS_INLINE Step runBackReferenceIgnoringCase() { return consumeCapturedText<true>(); }

    // Of a run of a lookbehind that has been read: the frame holds the last place where it has ended. See Enclosure::endOfBackwardRun().
    ALWAYS_INLINE Step runBackwardRun()
    {
        if (!tryReserveFrames(1))
            return Step::NeedsFrames;
        push(position, 0, 0);
        return Step::Next;
    }

    ALWAYS_INLINE Step resumeBackwardRun()
    {
        if constexpr (!isFull)
            RELEASE_ASSERT_NOT_REACHED();
        else {
            const FlatOp* from = opOf(top[-1]);
            enclosure.continueBackwardRun(program, *from, input, registers(), top[-1]);
            position = top[-1].position;
            if (position == Enclosure<CharType>::cannotReadBackward) {
                --top;
                return Step::Failed;
            }
            op = from;
            return Step::Next;
        }
    }

    ALWAYS_INLINE Step resumeChoice()
    {
        const FlatOp* from = opOf(top[-1]);
        position = top[-1].position;
        popChoice(from);
        return jumpTo(from->target);
    }

    ALWAYS_INLINE Step runRecordFailure() { RELEASE_ASSERT_NOT_REACHED(); }

    ALWAYS_INLINE Step resumeRecordFailure()
    {
        const FlatFrame& frame = *--top;
        recordFailedSearch(frame.limit, frame);
        return Step::Failed;
    }

    ALWAYS_INLINE Step resumeChoiceByFirst() { return resumeChoice(); }
    ALWAYS_INLINE Step resumeChoiceByTable() { return resumeChoice(); }
    ALWAYS_INLINE Step resumeNegativeLookaheadBegin() { return resumeChoice(); }

    ALWAYS_INLINE Step resumeGreedyLoopChoice()
    {
        const FlatFrame& frame = top[-1];
        const FlatOp* from = opOf(frame);
        position = frame.position;
        registers()[from->registerIndex] = frame.limit;
        popChoice(from);
        return jumpTo(from->target);
    }

    ALWAYS_INLINE Step resumeGreedyRun()
    {
        if constexpr (isFull) {
            FlatFrame* frame = top - 1;
            const FlatOp* from = opOf(*frame);
            if (isMemoized(from)) [[unlikely]]
                return resumeMemoizedGreedyRun<false>(from);
            position = frame->position -= widthBefore(frame->position);
            if (position == frame->limit)
                --top;
            op = from;
            return Step::Next;
        } else {
            FlatFrame* frame = top - 1;
            const FlatOp* from = opOf(*frame);
            if (isMemoized(from)) [[unlikely]]
                return resumeMemoizedGreedyRun<false>(from);
            position = --frame->position;
            if (position == frame->limit)
                --top;
            op = from;
            return Step::Next;
        }
    }

    ALWAYS_INLINE Step resumeGreedyRunBeforeKnownCharacters()
    {
        FlatFrame* frame = top - 1;
        const FlatOp* from = opOf(*frame);
        if (isMemoized(from)) [[unlikely]]
            return resumeMemoizedGreedyRun<true>(from);
        position = frame->position - 1;
        while (position > frame->limit && !contains(firstSets[from->firstSet], input[position]))
            --position;
        frame->position = position;
        if (position == frame->limit)
            --top;
        op = from;
        return Step::Next;
    }

    ALWAYS_INLINE Step resumeLazyRunBeforeKnownCharacters()
    {
        if constexpr (isFull) {
            FlatFrame* frame = top - 1;
            const FlatOp* from = opOf(*frame);
            if (isMemoized(from)) [[unlikely]]
                return resumeMemoizedLazyRun<true>(from);
            position = frame->position;
            do {
                if (!extendLazyRun(from, frame->limit, frame->extra)) {
                    --top;
                    return Step::Failed;
                }
                ++frame->limit;
            } while (position < length && !contains(firstSets[from->firstSet], input[position]));
            frame->position = position;
            op = from;
            return Step::Next;
        } else {
            FlatFrame* frame = top - 1;
            const FlatOp* from = opOf(*frame);
            if (isMemoized(from)) [[unlikely]]
                return resumeMemoizedLazyRun<true>(from);
            position = frame->position;
            do {
                if (frame->limit == from->argument || position >= frame->extra || !contains(characterSets[from->set], input[position])) {
                    --top;
                    return Step::Failed;
                }
                ++frame->limit;
                ++position;
            } while (position < length && !contains(firstSets[from->firstSet], input[position]));
            frame->position = position;
            op = from;
            return Step::Next;
        }
    }

    ALWAYS_INLINE Step resumeLazyRun()
    {
        if constexpr (isFull) {
            FlatFrame* frame = top - 1;
            const FlatOp* from = opOf(*frame);
            if (isMemoized(from)) [[unlikely]]
                return resumeMemoizedLazyRun<false>(from);
            position = frame->position;
            if (extendLazyRun(from, frame->limit, frame->extra)) {
                ++frame->limit;
                frame->position = position;
                op = from;
                return Step::Next;
            }
            --top;
            return Step::Failed;
        } else {
            FlatFrame* frame = top - 1;
            const FlatOp* from = opOf(*frame);
            if (isMemoized(from)) [[unlikely]]
                return resumeMemoizedLazyRun<false>(from);
            if (frame->limit < from->argument && frame->position < frame->extra && contains(characterSets[from->set], input[frame->position])) {
                ++frame->limit;
                position = ++frame->position;
                op = from;
                return Step::Next;
            }
            --top;
            return Step::Failed;
        }
    }

    ALWAYS_INLINE Step resumeLogged()
    {
        const FlatFrame& frame = *--top;
        undo(*opOf(frame), frame);
        return Step::Failed;
    }

    ALWAYS_INLINE Step resumeLoggedCaptureStart() { return resumeLogged(); }
    ALWAYS_INLINE Step resumeLoggedCaptureEnd() { return resumeLogged(); }
    ALWAYS_INLINE Step resumeLoggedClearCaptures() { return resumeLogged(); }
    ALWAYS_INLINE Step resumeLoggedCaptureEmpty() { return resumeLogged(); }
    ALWAYS_INLINE Step resumeLoggedCapturedRun() { return resumeLogged(); }
    ALWAYS_INLINE Step resumeLoggedSavePosition() { return resumeLogged(); }
    ALWAYS_INLINE Step resumeLoggedSetRegister() { return resumeLogged(); }
    ALWAYS_INLINE Step resumeLoggedIncrement() { return resumeLogged(); }

    ALWAYS_INLINE void undo(const FlatOp& from, const FlatFrame& frame)
    {
        switch (from.kind) {
        case Kind::LoggedCaptureStart:
        case Kind::LoggedCaptureEnd:
            output[from.argument] = frame.position;
            return;
        case Kind::LoggedCaptureEmpty:
        case Kind::LoggedCapturedRun:
        case Kind::LoggedClearCaptures:
            output[frame.position << 1] = frame.limit;
            output[(frame.position << 1) + 1] = frame.extra;
            return;
        case Kind::LoggedSavePosition:
        case Kind::LoggedSetRegister:
        case Kind::LoggedIncrement:
            registers()[from.registerIndex] = frame.position;
            return;
        case Kind::GreedyLoopChoice:
            registers()[from.registerIndex] = frame.limit;
            return;
        case Kind::Choice:
        case Kind::ChoiceByFirst:
        case Kind::ChoiceByTable:
        case Kind::NegativeLookaheadBegin:
        case Kind::GreedyRun:
        case Kind::LazyRun:
        case Kind::GreedyRunBeforeKnownCharacters:
        case Kind::LazyRunBeforeKnownCharacters:
        case Kind::BackwardRun:
        case Kind::RecordFailure:
            return;
        FOR_EACH_FLAT_OP_WITHOUT_FRAME(FLAT_OP_CASE_LABEL)
            break;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    static ALWAYS_INLINE bool restoresCapture(Kind kind)
    {
        switch (kind) {
        case Kind::LoggedCaptureStart:
        case Kind::LoggedCaptureEnd:
        case Kind::LoggedCaptureEmpty:
        case Kind::LoggedCapturedRun:
        case Kind::LoggedClearCaptures:
            return true;
        case Kind::Choice:
        case Kind::ChoiceByFirst:
        case Kind::ChoiceByTable:
        case Kind::GreedyLoopChoice:
        case Kind::NegativeLookaheadBegin:
        case Kind::GreedyRun:
        case Kind::LazyRun:
        case Kind::GreedyRunBeforeKnownCharacters:
        case Kind::LazyRunBeforeKnownCharacters:
        case Kind::BackwardRun:
        case Kind::LoggedSavePosition:
        case Kind::LoggedSetRegister:
        case Kind::LoggedIncrement:
        case Kind::RecordFailure:
            return false;
        FOR_EACH_FLAT_OP_WITHOUT_FRAME(FLAT_OP_CASE_LABEL)
            break;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    ALWAYS_INLINE Step runOp()
    {
        switch (op->kind) {
#define FLAT_OP_CASE(name) case Kind::name: return run##name();
        FOR_EACH_FLAT_OP(FLAT_OP_CASE)
#undef FLAT_OP_CASE
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    ALWAYS_INLINE Step resumeTopFrame()
    {
        switch (opOf(top[-1])->kind) {
#define FLAT_OP_CASE(name) case Kind::name: return resume##name();
        FOR_EACH_FLAT_OP_PUSHING_FRAME(FLAT_OP_CASE)
#undef FLAT_OP_CASE
        FOR_EACH_FLAT_OP_WITHOUT_FRAME(FLAT_OP_CASE_LABEL)
            break;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    ALWAYS_INLINE Step backtrack()
    {
        for (;;) {
            if constexpr (!isFull && sizeof(CharType) > 1) {
                if (enclosure.hasMetSurrogate && program.decodesSurrogatePairs) [[unlikely]]
                    return Step::NoMatch;
            }
            if (top == bottom) {
                if (program.triesOnlyOnce || matchStart >= length)
                    return Step::NoMatch;
                ++matchStart;
                if constexpr (isFull)
                    resetCaptures(program, output, op - ops);
                else {
                    for (unsigned i = 2; i < slots; ++i)
                        output[i] = offsetNoMatch;
                }
                if (!beginAttempt())
                    return Step::NoMatch;
                if constexpr (remembers || isFull)
                    op = ops + program.laterAttemptsBeginAt;
                return Step::Jumped;
            }
            if (!--remainingSteps) [[unlikely]]
                return Step::HitLimit;
            Step step = resumeTopFrame();
            if (step != Step::Failed)
                return step;
        }
    }

    const FlatProgram& program;
    const FlatOp* const ops;
    const CharacterSetBits* const characterSets;
    const FirstSetBits* const firstSets;
    const uint16_t* const dispatchClasses;
    const uint32_t* const dispatchEntries;
    const std::span<const CharacterRange> wideRanges;
    const CharType* const input;
    const unsigned length;
    unsigned* const output;
    const unsigned slots;
    const size_t framesOfRegisters;
    Enclosure<CharType>& enclosure;
    unsigned matchStart;
    uint64_t remainingSteps;
    uint32_t* const memo;
    MemoTableParts* const memoTableParts;

    const FlatOp* op { nullptr };
    unsigned position { 0 };
    FlatFrame* top { nullptr };

    FlatFrame* storage { nullptr };
    FlatFrame* storageEnd { nullptr };
    FlatFrame* bottom { nullptr };
    size_t framesNeeded { 0 };
};

template<typename CharType>
static NEVER_INLINE JSRegExpResult runFullMachine(const FlatProgram& program, const CharType* input, Enclosure<CharType>& enclosure, unsigned* output, uint32_t* memo, MemoTableParts* memoTableParts)
{
    return Machine<CharType, true, true>(program, std::span { input, enclosure.length }, enclosure.startOffset(), output, enclosure, memo, memoTableParts).run();
}

template<typename CharType, bool isFull = false>
static NEVER_INLINE JSRegExpResult matchForgetting(const FlatProgram& program, const CharType* input, unsigned length, unsigned start, unsigned* output, unsigned steps, bool skipsStarts = true)
{
    Enclosure<CharType> enclosure { { start, { }, { }, skipsStarts }, length, steps };
    JSRegExpResult result;
    if constexpr (isFull)
        result = runFullMachine(program, input, enclosure, output, nullptr, nullptr);
    else
        result = enclosure.resultUnlessGivenUp(program, Machine<CharType, false>(program, std::span { input, length }, start, output, enclosure).run());
    // The JIT makes an attempt at every position, and can run out of iterations at one that the required strings or the preceding unit rule out. Giving up has the same result as no match, so the search is repeated only for a match after such a position.
    if (result == JSRegExpResult::Match && output[0] != start && skipsStarts && program.jitCountsTurns && (!program.requiredTexts.isEmpty() || program.precedingUnits)) [[unlikely]]
        return matchForgetting<CharType, isFull>(program, input, length, start, output, steps, false);
    return result;
}

template<typename CharType, bool isFull = false>
static NEVER_INLINE JSRegExpResult matchRemembering(const FlatProgram& program, const CharType* input, unsigned length, unsigned start, unsigned* output, FlatMatchPolicy policy, unsigned steps = matchLimit, uint64_t placesLeftToPass = std::numeric_limits<uint64_t>::max())
{
    ASSERT(isFull || !program.captureKeyedMemoRows);
    constexpr uint64_t maxEntries = 32 * MB / sizeof(uint32_t);
    uint64_t places = static_cast<uint64_t>(length) + 1;
    uint64_t entries = program.positionKeyedMemoRows * places;
    // Run-suffix rows assume one unit per character. Next to a capture-keyed table they may use at most half of the limit. Alone they may pass it: without them, runs take time that grows with the square of the subject.
    uint64_t entriesWithRunSuffixes = entries + program.runSuffixMemoRows * places;
    bool tracksRunSuffixes = !(isFull && program.decodesSurrogatePairs) && (!program.captureKeyedMemoRows || entriesWithRunSuffixes <= maxEntries / 2);
    if (tracksRunSuffixes)
        entries = entriesWithRunSuffixes;
    bool entersCaptureKeyedRowsByPosition = program.captureKeyedMemoRows && program.memoRows * places <= maxEntries / 2;
    if (entersCaptureKeyedRowsByPosition)
        entries = program.memoRows * places;
    bool hasRoom = program.memoRows && program.positionKeyedMemoRows * places <= maxEntries;
    // Indexes have to fit in 32 bits.
    constexpr uint64_t maxCaptureStartsPerPosition = 64;
    CaptureKeyedMemoTable slots(2 * program.referencedGroups.size(), std::bit_floor(std::min(program.captureKeyedMemoRows * places * std::min(places, maxCaptureStartsPerPosition), (maxEntries - std::min(entries, maxEntries)) / program.captureKeyedSlotSize())));
    if (program.captureKeyedMemoRows)
        hasRoom = hasRoom && slots.maxSlotCount && program.memoRows * places < std::numeric_limits<uint32_t>::max() && slots.tryResize(std::min(slots.maxSlotCount, CaptureKeyedMemoTable::initialSlotCount));
    if (program.captureKeyedMemoRows && (program.countsTurns || program.jitCountsTurns))
        placesLeftToPass = std::min<uint64_t>(placesLeftToPass, 4ull * matchLimit);
    // The full machine treats a null pointer as no table.
    Vector<uint32_t> memo;
    if (!hasRoom || !memo.tryGrow(std::max<uint64_t>(entries, 1))) {
        // Without a table this would be the search that the JIT has given up.
        if (policy == FlatMatchPolicy::RemembersBehindMatchLimit)
            return JSRegExpResult::ErrorHitLimit;
        // The machine that keeps no table and is not the full one begins every attempt at the first op.
        if (program.laterAttemptsBeginAt)
            return matchForgetting<CharType, true>(program, input, length, start, output, matchLimit);
        return matchForgetting<CharType, isFull>(program, input, length, start, output, matchLimit);
    }
    zeroSpan(memo.mutableSpan());
    Enclosure<CharType> enclosure { { start }, length, steps };
    MemoTableParts memoTableParts { slots, tracksRunSuffixes, placesLeftToPass, entersCaptureKeyedRowsByPosition, Vector<KnownRun>(program.characterSets.size()) };
    if constexpr (isFull)
        return runFullMachine(program, input, enclosure, output, memo.mutableSpan().data(), &memoTableParts);
    JSRegExpResult result = Machine<CharType, true>(program, std::span { input, length }, start, output, enclosure, memo.mutableSpan().data(), &memoTableParts).run();
    return enclosure.resultUnlessGivenUp(program, result);
}

// Less than matchLimit, which stands for: nothing to start over with. See Machine::goesOnBehindLimit().
static ALWAYS_INLINE unsigned stepsBeforeStartingOver(unsigned stepsPerCharacter, unsigned length)
{
    return static_cast<unsigned>(std::min<uint64_t>(matchLimit - 1, stepsPerCharacter * (static_cast<uint64_t>(length) + 32)));
}

template<typename CharType>
static JSRegExpResult matchIfSubjectHoldsText(const FlatProgram& program, std::span<const CharType> input, unsigned start, unsigned* output)
{
    if (!holdsRequiredText(*program.textOfEveryMatch, input, start)) {
        if (!program.textOfEveryMatch->allowsEmptyMatchAtEnd)
            return JSRegExpResult::NoMatch;
        start = input.size();
    }
    unsigned steps = program.stepsPerCharacterBehindLookForText ? stepsBeforeStartingOver(program.stepsPerCharacterBehindLookForText, input.size()) : matchLimit;
    return matchForgetting(program, input.data(), input.size(), start, output, steps);
}

template<typename CharType, bool isFull>
static NEVER_INLINE JSRegExpResult matchBehindLimit(const FlatProgram& program, const CharType* input, const Enclosure<CharType>& enclosure, unsigned* output)
{
    if (enclosure.steps == FlatProgram::stepsBeforeLookingForText)
        return matchIfSubjectHoldsText(program, std::span { input, enclosure.length }, enclosure.startOffset(), output);
    if (enclosure.steps == matchLimit || program.jitCountsTurns)
        return JSRegExpResult::ErrorHitLimit;
    if (program.programThatStepsBackwardByCharacter)
        return matchRemembering<CharType, true>(*program.programThatStepsBackwardByCharacter, input, enclosure.length, enclosure.startOffset(), output, FlatMatchPolicy::HandsOverEarly);
    if (program.programThatFindsEndsOfRuns)
        return matchByPolicy<CharType, true>(*program.programThatFindsEndsOfRuns, std::span { input, enclosure.length }, enclosure.startOffset(), output, FlatMatchPolicy::HandsOverEarly);
    if (isFull || program.captureKeyedMemoRows)
        return matchRemembering<CharType, true>(program, input, enclosure.length, enclosure.startOffset(), output, FlatMatchPolicy::HandsOverEarly);
    return matchRemembering(program, input, enclosure.length, enclosure.startOffset(), output, FlatMatchPolicy::HandsOverEarly);
}

template<typename CharType, bool isFull>
static JSRegExpResult matchByPolicy(const FlatProgram& program, std::span<const CharType> input, unsigned start, unsigned* output, FlatMatchPolicy policy)
{
    unsigned length = input.size();
    unsigned stepsPerCharacter = isFull ? program.stepsPerCharacterBeforeStoppingOnFullMachine : program.stepsPerCharacterBeforeStopping;
    if (policy == FlatMatchPolicy::HandsOverEarly && stepsPerCharacter)
        return matchForgetting<CharType, isFull>(program, input.data(), length, start, output, stepsBeforeStartingOver(stepsPerCharacter, length));
    if (program.countsTurns || policy != FlatMatchPolicy::HandsOverEarly) {
        uint64_t placesLeftToPass = std::numeric_limits<uint64_t>::max();
        unsigned steps = matchLimit;
        if (policy == FlatMatchPolicy::RemembersBehindMatchLimit) {
            placesLeftToPass = matchLimit / 4;
            constexpr uint64_t stepsPerEntry = 16;
            if (program.captureKeyedMemoRows)
                steps = static_cast<unsigned>(std::min<uint64_t>(matchLimit - 1, stepsPerEntry * program.memoRows * (static_cast<uint64_t>(length) + 32)));
        }
        if (isFull || program.captureKeyedMemoRows)
            return matchRemembering<CharType, true>(program, input.data(), length, start, output, policy, steps, placesLeftToPass);
        return matchRemembering(program, input.data(), length, start, output, policy, steps, placesLeftToPass);
    }
    return matchForgetting<CharType, isFull>(program, input.data(), length, start, output, matchLimit);
}

template<typename CharType>
static ALWAYS_INLINE JSRegExpResult matchOneSetOrRun(const FlatProgram& program, std::span<const CharType> input, unsigned start, unsigned* output, StartSearch& search)
{
    const FlatOp& op = program.ops[0];
    const CharacterSetBits& members = program.characterSets[op.set];
    auto isMember = [&](CharType unit) ALWAYS_INLINE_LAMBDA {
        return unit > 0xff ? wideRangesContain(program.wideRanges.span(), members, unit) : contains(members, program.wideRanges.span(), static_cast<Latin1Character>(unit));
    };
    unsigned length = input.size();
    for (unsigned from = start; from < length; ++from) {
        // RequiredTextsAlone has no tables. The set is cheaper to ask than the texts are to find.
        if (program.startScan == FlatStartScan::OneCharacter || program.hasStartTable()) {
            from = findStartByTables<CharType, SkipsStarts::No>(program, input.data(), length, from, search);
            if (from >= length)
                break;
        }
        if (!isMember(input[from]))
            continue;
        unsigned end = from + 1;
        if (op.kind != FlatOp::Kind::Set) {
            while (end < length && isMember(input[end]))
                ++end;
        }
        output[0] = from;
        output[1] = end;
        return JSRegExpResult::Match;
    }
    return JSRegExpResult::NoMatch;
}

template<typename CharType>
static ALWAYS_INLINE JSRegExpResult matchWholeTexts(const FlatProgram::WholeTexts& wholeTexts, std::span<const CharType> input, unsigned start, unsigned* output)
{
    unsigned length = input.size();
    if (start || !length || length > wholeTexts.greatestLength)
        return JSRegExpResult::NoMatch;
    const uint32_t* places = wholeTexts.places.span().data();
    const FlatProgram::WholeTexts::Text* texts = wholeTexts.texts.span().data();
    unsigned mask = wholeTexts.places.size() - 1;
    for (unsigned place = FlatProgram::WholeTexts::placeOf(length, input[0], input[length - 1]) & mask; uint32_t entry = places[place]; place = (place + 1) & mask) {
        const auto& text = texts[entry - 1];
        if (text.length != length)
            continue;
        const char16_t* units = wholeTexts.units.span().data() + text.begin;
        unsigned same = 0;
        while (same < length && units[same] == input[same])
            ++same;
        if (same == length) {
            output[0] = 0;
            output[1] = length;
            return JSRegExpResult::Match;
        }
    }
    return JSRegExpResult::NoMatch;
}

// A guess at whether the attempt gets anywhere.
template<typename CharType>
static bool firstStepTakes(const FlatProgram& program, CharType unit, unsigned start)
{
    using Kind = FlatOp::Kind;
    auto isMember = [&](const FlatOp& op) {
        const CharacterSetBits& members = program.characterSets[op.set];
        return unit > 0xff ? wideRangesContain(program.wideRanges.span(), members, unit) : contains(members, program.wideRanges.span(), static_cast<Latin1Character>(unit));
    };
    constexpr size_t mostOpsAsked = 8;
    for (const FlatOp& op : program.ops.span().first(std::min(mostOpsAsked, program.ops.size()))) {
        switch (op.kind) {
        case Kind::InputStart:
            if (start)
                return false;
            break;
        case Kind::Choice:
        case Kind::ChoiceByFirst:
        case Kind::GreedyLoopChoice:
        case Kind::NeedsInput:
        case Kind::NeedsInputElseJump:
        case Kind::CaptureStart:
        case Kind::LoggedCaptureStart:
        case Kind::ClearCaptures:
        case Kind::LoggedClearCaptures:
            break;
        case Kind::Character:
            return unit == op.argument;
        case Kind::Text:
            return unit == program.text[op.argument];
        case Kind::CasedText:
            return (unit | program.text[op.argument + op.target]) == program.text[op.argument];
        case Kind::Set:
        case Kind::SetCount:
            return isMember(op);
        case Kind::GreedyRun:
        case Kind::LazyRun:
        case Kind::GreedyRunBeforeKnownCharacters:
        case Kind::LazyRunBeforeKnownCharacters:
        case Kind::PossessiveRun:
        case Kind::CapturedRun:
        case Kind::LoggedCapturedRun:
            if (isMember(op))
                return true;
            break;
        default:
            return false;
        }
    }
    return false;
}

// Whatever is not the common case.
template<typename CharType>
static NEVER_INLINE JSRegExpResult matchOutOfLine(const FlatProgram& program, std::span<const CharType> input, unsigned start, unsigned* output, FlatMatchPolicy policy)
{
    if (program.wholeTexts && policy == FlatMatchPolicy::HandsOverEarly)
        return matchWholeTexts(*program.wholeTexts, input, start, output);
    if (program.isOneSetOrRun && policy == FlatMatchPolicy::HandsOverEarly)
    {
        StartSearch search { start };
        return matchOneSetOrRun(program, input, start, output, search);
    }
    if (program.needsFullMachine)
        return matchByPolicy<CharType, true>(program, input, start, output, policy);
    if (program.textOfEveryMatch && policy == FlatMatchPolicy::HandsOverEarly) {
        size_t lengthLeft = input.size() - start;
        if (lengthLeft >= FlatProgram::leastLengthLookedThroughFirst && lengthLeft <= FlatProgram::greatestLengthLookedThroughFirst && firstStepTakes(program, input[start], start))
            return matchIfSubjectHoldsText(program, input, start, output);
        return matchForgetting(program, input.data(), input.size(), start, output, FlatProgram::stepsBeforeLookingForText);
    }
    return matchByPolicy<CharType, false>(program, input, start, output, policy);
}

template<typename CharType>
static ALWAYS_INLINE JSRegExpResult match(const FlatProgram& program, std::span<const CharType> input, unsigned start, unsigned* output, FlatMatchPolicy policy)
{
    unsigned length = input.size();
    // Most expressions of a lexer fail here.
    if (program.firstUnits.isKnown && start < length && !program.firstUnits.contains(input[start]))
        return JSRegExpResult::NoMatch;
    if (policy == FlatMatchPolicy::HandsOverEarly && program.stepsPerCharacterBeforeStopping) [[likely]]
        return matchForgetting(program, input.data(), length, start, output, stepsBeforeStartingOver(program.stepsPerCharacterBeforeStopping, length));
    if (policy != FlatMatchPolicy::HandsOverEarly || program.isEnteredOutOfLine)
        return matchOutOfLine(program, input, start, output, policy);
    return matchForgetting(program, input.data(), length, start, output, matchLimit);
}

} // anonymous namespace

JSRegExpResult matchFlatProgram(const FlatProgram& program, std::span<const Latin1Character> input, unsigned start, unsigned* output, FlatMatchPolicy policy)
{
    return match(program, input, start, output, policy);
}

// A match that meets a surrogate is made twice: see FlatProgram::decodesSurrogatePairs. `"<\u{1d236}/env>".replace(pattern, ..)`: in a short text the first match is all for nothing,
// so a short text with a surrogate in it goes to the full machine at once. In a long one the search for a place to begin at may pass every surrogate by, and the full machine searches more slowly.
static ALWAYS_INLINE bool isShortAndHoldsSurrogate(std::span<const char16_t> input, unsigned start)
{
    constexpr size_t stride = SIMD::stride<uint16_t>;
    if (start >= input.size() || input.size() - start > 2 * stride)
        return false;
    size_t available = input.size() - start;
    const uint16_t* units = std::bit_cast<const uint16_t*>(input.data() + start);
    if (available < stride) {
        for (size_t index = 0; index < available; ++index) {
            if (U16_IS_SURROGATE(units[index]))
                return true;
        }
        return false;
    }
    auto surrogatesIn = [](const uint16_t* eight) ALWAYS_INLINE_LAMBDA {
        return SIMD::equal(SIMD::bitAnd(SIMD::load(eight), SIMD::splat<uint16_t>(0xf800)), SIMD::splat<uint16_t>(0xd800));
    };
    // The last eight overlap the first.
    return SIMD::isNonZero(SIMD::bitOr(surrogatesIn(units), surrogatesIn(units + available - stride)));
}

JSRegExpResult matchFlatProgram(const FlatProgram& program, StringView input, unsigned start, unsigned* output, FlatMatchPolicy policy)
{
    SuperSamplerScope superSamplerScope(false);
    if (input.is8Bit())
        return match(program, input.span8(), start, output, policy);
    if (program.decodesSurrogatePairs && isShortAndHoldsSurrogate(input.span16(), start))
        return matchByPolicy<char16_t, true>(program, input.span16(), start, output, policy);
    return match(program, input.span16(), start, output, policy);
}

template<typename CharType>
static NEVER_INLINE bool collectOneSetOrRun(const FlatProgram& program, std::span<const CharType> input, Vector<unsigned, 128>& matches)
{
    StartSearch search { 0 };
    std::array<unsigned, 2> output;
    for (unsigned from = 0; matchOneSetOrRun(program, input, from, output.data(), search) == JSRegExpResult::Match; from = output[1]) {
        if (!matches.tryAppend(std::span<const unsigned> { output })) [[unlikely]]
            return false;
    }
    return true;
}

bool collectMatchesOfOneSetOrRun(const FlatProgram& program, StringView input, Vector<unsigned, 128>& matches)
{
    return input.is8Bit() ? collectOneSetOrRun(program, input.span8(), matches) : collectOneSetOrRun(program, input.span16(), matches);
}

JSRegExpResult matchFlatProgramBehindSurrogate(const FlatProgram& program, StringView input, unsigned start, unsigned* output, FlatMatchPolicy policy)
{
    return matchByPolicy<char16_t, true>(program, input.span16(), start, output, policy);
}

void validateFlatProgramResult(const FlatProgram& program, StringView input, unsigned start, RegExpMatchOutcome flat, RegExpMatchOutcome interpreter)
{
    auto isMatchOrNoMatch = [](JSRegExpResult result) {
        return result == JSRegExpResult::Match || result == JSRegExpResult::NoMatch;
    };
    if (!isMatchOrNoMatch(flat.result) || !isMatchOrNoMatch(interpreter.result))
        return;
    bool same = flat.result == interpreter.result;
    for (unsigned i = 0; same && flat.result == JSRegExpResult::Match && i <= program.numSubpatterns; ++i) {
        same = flat.output[i << 1] == interpreter.output[i << 1];
        if (same && interpreter.output[i << 1] != offsetNoMatch)
            same = flat.output[(i << 1) + 1] == interpreter.output[(i << 1) + 1];
    }
    if (!same) {
        dataLogLn("validateRegExpFlatProgram: results differ at start ", start, ": flat program ", static_cast<int>(flat.result), " interpreter ", static_cast<int>(interpreter.result));
        for (unsigned i = 0; i <= program.numSubpatterns; ++i)
            dataLogLn("  group ", i, ": flat program ", static_cast<int>(flat.output[i << 1]), ",", static_cast<int>(flat.output[(i << 1) + 1]), " interpreter ", static_cast<int>(interpreter.output[i << 1]), ",", static_cast<int>(interpreter.output[(i << 1) + 1]));
        dataLogLn("  subject: ", input);
        CRASH();
    }
}

#undef FLAT_OP_CASE_LABEL

} }

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
