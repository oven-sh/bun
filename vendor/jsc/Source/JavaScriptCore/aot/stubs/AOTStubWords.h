/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTInstanceLayout.h"
#include "AOTStubFrames.h"
#include <bit>
#include <type_traits>
#include <wtf/Assertions.h>
#include <wtf/PtrTag.h>
#include <wtf/StdLibExtras.h>

namespace JSC { namespace AOT {

struct BoxedCallEntry {
    static constexpr unsigned minArgumentCount = 0;
    static constexpr unsigned maxArgumentCount = 4;
    static constexpr unsigned sizeShift = 6;

    static constexpr ptrdiff_t offsetOfNativeFunction() { return 0; }
    static constexpr ptrdiff_t offsetOfTarget(unsigned argumentCount)
    {
        ASSERT_UNDER_CONSTEXPR_CONTEXT(argumentCount >= minArgumentCount && argumentCount <= maxArgumentCount);
        return static_cast<ptrdiff_t>((1 + argumentCount - minArgumentCount) * sizeof(void*));
    }

    const void* nativeFunction;
    const void* targets[maxArgumentCount - minArgumentCount + 1];
    const void* unused[2];
};
static_assert(sizeof(BoxedCallEntry) == 1u << BoxedCallEntry::sizeShift);
static_assert(OBJECT_OFFSETOF(BoxedCallEntry, nativeFunction) == BoxedCallEntry::offsetOfNativeFunction());
static_assert(OBJECT_OFFSETOF(BoxedCallEntry, targets) == BoxedCallEntry::offsetOfTarget(BoxedCallEntry::minArgumentCount));

struct StubWords {
    static constexpr unsigned numberOfBoxedCallEntries = 128;
    static constexpr unsigned rowOfBoxedCallToLookUp = 0;
    static constexpr unsigned rowWithoutBoxedCall = numberOfBoxedCallEntries + 1;
    static constexpr unsigned numberOfBoxedCallRows = rowWithoutBoxedCall + 1;
    static constexpr unsigned boxedCallHashShift = 4;
    static constexpr unsigned numberOfCompiledMethodsOfArray = 13;

    static constexpr unsigned indexOfBoxedCall(uintptr_t nativeFunctionBits) { return (nativeFunctionBits >> boxedCallHashShift) % numberOfBoxedCallEntries; }

    bool isReturnAddress(StubFrameKind kind, uint64_t wordOfFrameRecord) const { return removeReturnAddressSignature(std::bit_cast<const void*>(wordOfFrameRecord)) == returnAddresses[static_cast<unsigned>(kind)]; }
    static constexpr ptrdiff_t offsetOfReturnAddressForTesting(StubFrameKind kind) { return offsetOfReturnAddress(kind); }

    const void* returnAddresses[numberOfStubFrameKinds];
#if !AOT_BOXED_CALLS_LIE_OUTSIDE_INSTANCE
    BoxedCallEntry boxedCallRows[numberOfBoxedCallRows];
#endif
    const void* closureEntrypoint;
    const void* slimClosureEntrypoint;
    const void* closureEntryWithLoadedArguments;
    uint64_t wordsOfCompiledMethodsOfArray[numberOfCompiledMethodsOfArray];
    uint64_t wordOfCompiledSort;
    const void* arrayPush;
    const void* arraySplice;
    const void* arrayUnshift;
    const void* unshiftWhole;
    const void* spliceWhole;

private:
    // Generated code compares with these words through AOTSavedCodeAddresses.h.
    friend struct ReturnAddressWord;
    static constexpr ptrdiff_t offsetOfReturnAddress(StubFrameKind kind) { return static_cast<ptrdiff_t>(static_cast<unsigned>(kind) * sizeof(void*)); }
};
static_assert(std::is_trivially_default_constructible_v<StubWords>);
static_assert(std::has_single_bit(StubWords::numberOfBoxedCallEntries));
static_assert(!OBJECT_OFFSETOF(StubWords, returnAddresses));

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
