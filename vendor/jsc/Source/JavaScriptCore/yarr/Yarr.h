/*
 * Copyright (C) 2009-2019 Apple Inc. All rights reserved.
 * Copyright (C) 2010 Peter Varga (pvarga@inf.u-szeged.hu), University of Szeged
 * All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY UNIVERSITY OF SZEGED ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL UNIVERSITY OF SZEGED OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "YarrErrorCode.h"
#include <climits>
#include <limits>

namespace JSC::Yarr {

#define YarrStackSpaceForBackTrackInfoPatternCharacter 2 // Only for !fixed quantifiers.
#define YarrStackSpaceForBackTrackInfoCharacterClass 2 // Greedy/NonGreedy, or FixedCount with unicode/unicodeSets flag.
#define YarrStackSpaceForBackTrackInfoBackReference 4
#define YarrStackSpaceForBackTrackInfoAlternative 1 // One per alternative.
#define YarrStackSpaceForBackTrackInfoParentheticalAssertion 1
#define YarrStackSpaceForBackTrackInfoParenthesesOnce 3
#define YarrStackSpaceForBackTrackInfoParenthesesTerminal 2
#define YarrStackSpaceForBackTrackInfoParentheses 4
#define YarrStackSpaceForDotStarEnclosure 2 // The start offset, and the end of the newline-free span known to follow it.

// First-character dispatch (YarrJIT) pays for its extra read only from a handful of alternatives
// and characters up; it emits one entry stub per (chain, alternative) pair (a store and a jump each)
// and gives up past the upper bounds. YarrPattern shapes groups it wants dispatched to fit these.
// The upper bounds are sized to take the flat expansion of \p{RGI_Emoji} (~2,800 alternatives,
// ~1,400 distinct first code points).
static constexpr unsigned alternationDispatchMinAlternatives = 4;
static constexpr unsigned alternationDispatchMinTotalSize = 12;
static constexpr unsigned alternationDispatchMaxChains = 2048;
static constexpr unsigned alternationDispatchMaxStubs = 4096;

static constexpr unsigned quantifyInfinite = UINT_MAX;
static constexpr uint64_t quantifyInfinite64 = std::numeric_limits<uint64_t>::max();
static constexpr unsigned offsetNoMatch = std::numeric_limits<unsigned>::max();

// The below limit restricts the number of "recursive" match calls in order to
// avoid spending exponential time on complex regular expressions.
static constexpr unsigned matchLimit = 100000000;

enum class MatchFrom { VMThread, CompilerThread };

enum class JSRegExpResult {
    Match = 1,
    NoMatch = 0,
    ErrorNoMatch = -1,
    JITCodeFailure = -2,
    ErrorHitLimit = -3,
    ErrorNoMemory = -4,
    ErrorInternal = -5,
};

enum class CharSize : uint8_t {
    Char8,
    Char16
};

enum class BuiltInCharacterClassID : unsigned {
    DigitClassID,
    SpaceClassID,
    WordClassID,
    DotClassID,
    BaseUnicodePropertyID,
};

enum class SpecificPattern : uint8_t {
    None,
    Atom,
    LeadingSpacesStar,
    LeadingSpacesPlus,
    TrailingSpacesStar,
    TrailingSpacesPlus,
    LeadingOrTrailingSpacesStar,
    LeadingOrTrailingSpacesPlus,
    Newlines,
    CharacterClass,
    CharacterClassPlus,
    OptionalCRThenLF,
};

enum class ExecutionMode : uint8_t {
    MatchOnly,
    IncludeSubpatterns,
    InlineTest
};

enum class PatternAnalysis : uint8_t {
    Skipped,
    CharacterClassForms,
    Performed,
};

struct BytecodePattern;

} // namespace JSC::Yarr
