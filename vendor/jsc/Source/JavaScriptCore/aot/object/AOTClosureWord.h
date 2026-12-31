/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTCellFormat.h"
#include <wtf/Assertions.h>

namespace JSC { namespace AOT {

struct ClosureWord {
    static constexpr unsigned numberOfOffsetBits = 32;
#if CPU(ARM64)
    static constexpr unsigned offsetUnit = 4;
#else
    static constexpr unsigned offsetUnit = 1;
#endif
    static constexpr unsigned functionShift = numberOfOffsetBits;
    static constexpr unsigned numberOfFunctionBits = 22;
    static constexpr unsigned borrowsArgumentShift = 54;
    static constexpr unsigned numberOfBorrowedArguments = 2;
    static constexpr unsigned returnsCaptureBit = borrowsArgumentShift + numberOfBorrowedArguments - 1;
    static constexpr unsigned endsItsTailCallsBit = 56;
    static constexpr unsigned takesNewTargetBit = 57;
    static constexpr unsigned numberOfParametersShift = 58;
    static constexpr unsigned numberOfParametersBits = 4;
    static constexpr unsigned isClosureWordBit = 62;
    static constexpr unsigned isNotCallableBit = 63;
    static constexpr unsigned topByteShift = 56;
    static_assert(functionShift + numberOfFunctionBits <= borrowsArgumentShift && borrowsArgumentShift + numberOfBorrowedArguments <= endsItsTailCallsBit && endsItsTailCallsBit < takesNewTargetBit);
    static_assert(numberOfParametersShift + numberOfParametersBits <= isClosureWordBit && isClosureWordBit + 1 == isNotCallableBit && numberOfParametersShift >= topByteShift);

    static constexpr uint64_t offsetMask = (1ULL << numberOfOffsetBits) - 1;
    static constexpr uint32_t functionMask = (1u << numberOfFunctionBits) - 1;
    static constexpr uint32_t firstReservedFunction = (functionMask & shapeBlockMarker) - 16;
    static constexpr uint64_t maxSizeOfCode = (offsetMask + 1) * offsetUnit;
    static constexpr unsigned maxNumberOfParameters = (1u << numberOfParametersBits) - 1;

    struct Entry {
        uint64_t distanceFromCode { 0 };
        unsigned numberOfParameters { 0 };
    };

    struct Flags {
        bool isNotCallable { false };
        bool takesNewTarget { false };
        uint8_t borrowedArguments { 0 };
        bool endsItsTailCalls { false };
        bool returnsCapture { false };

        friend constexpr bool operator==(const Flags&, const Flags&) = default;
    };

    static constexpr bool canEncode(Entry entry, uint32_t function)
    {
        return entry.distanceFromCode && !(entry.distanceFromCode % offsetUnit) && entry.distanceFromCode < maxSizeOfCode
            && entry.numberOfParameters <= maxNumberOfParameters && function < firstReservedFunction;
    }

    static constexpr uint32_t encodeUpperHalf(unsigned numberOfParameters, uint32_t function, Flags flags)
    {
        RELEASE_ASSERT_UNDER_CONSTEXPR_CONTEXT(numberOfParameters <= maxNumberOfParameters && function < firstReservedFunction && !(flags.borrowedArguments >> numberOfBorrowedArguments));
        RELEASE_ASSERT_UNDER_CONSTEXPR_CONTEXT(!flags.returnsCapture || (!numberOfParameters && !(flags.borrowedArguments >> 1)));
        return function
            | static_cast<uint32_t>(flags.borrowedArguments) << (borrowsArgumentShift - numberOfOffsetBits)
            | static_cast<uint32_t>(flags.returnsCapture) << (returnsCaptureBit - numberOfOffsetBits)
            | static_cast<uint32_t>(flags.endsItsTailCalls) << (endsItsTailCallsBit - numberOfOffsetBits)
            | static_cast<uint32_t>(flags.takesNewTarget) << (takesNewTargetBit - numberOfOffsetBits)
            | static_cast<uint32_t>(maxNumberOfParameters - numberOfParameters) << (numberOfParametersShift - numberOfOffsetBits)
            | 1u << (isClosureWordBit - numberOfOffsetBits)
            | static_cast<uint32_t>(flags.isNotCallable) << (isNotCallableBit - numberOfOffsetBits);
    }

    static constexpr uint64_t encode(Entry entry, uint32_t function, Flags flags)
    {
        RELEASE_ASSERT_UNDER_CONSTEXPR_CONTEXT(canEncode(entry, function));
        return entry.distanceFromCode / offsetUnit | static_cast<uint64_t>(encodeUpperHalf(entry.numberOfParameters, function, flags)) << numberOfOffsetBits;
    }

    static constexpr uint32_t closureNumberOf(uint64_t word) { return word >> functionShift & functionMask; }
    static constexpr uintptr_t addressOf(uint64_t word, uintptr_t code) { return code + (word & offsetMask) * offsetUnit; }
    static constexpr unsigned numberOfParametersOf(uint64_t word) { return maxNumberOfParameters - (word >> numberOfParametersShift & maxNumberOfParameters); }
    static constexpr int8_t minTopByteOfCalleeTaking(unsigned numberOfArguments)
    {
        RELEASE_ASSERT_UNDER_CONSTEXPR_CONTEXT(numberOfArguments <= maxNumberOfParameters);
        return static_cast<int8_t>(1u << (isClosureWordBit - topByteShift) | (maxNumberOfParameters - numberOfArguments) << (numberOfParametersShift - topByteShift));
    }
    static constexpr int64_t minWordOfCalleeTaking(unsigned numberOfArguments) { return static_cast<int64_t>(minTopByteOfCalleeTaking(numberOfArguments)) << topByteShift; }
    static constexpr bool isCallable(uint64_t word) { return !(word >> isNotCallableBit); }
    static constexpr bool takesNewTarget(uint64_t word) { return word >> takesNewTargetBit & 1; }
    static constexpr uint8_t borrowedArgumentsOf(uint64_t word) { return word >> borrowsArgumentShift & ((1u << numberOfBorrowedArguments) - 1); }
    // A callee without parameters in registers may still have a list of its arguments. One that reads only their number has this bit too.
    static constexpr uint32_t maskOfNoArgumentRead = 1u << (isNotCallableBit - numberOfOffsetBits) | 1u << (isClosureWordBit - numberOfOffsetBits) | maxNumberOfParameters << (numberOfParametersShift - numberOfOffsetBits) | 1u << (borrowsArgumentShift - numberOfOffsetBits);
    static constexpr uint32_t upperHalfWhereNoArgumentIsRead = maskOfNoArgumentRead & ~(1u << (isNotCallableBit - numberOfOffsetBits));
    static constexpr bool readsNoArgument(uint64_t word) { return (static_cast<uint32_t>(word >> numberOfOffsetBits) & maskOfNoArgumentRead) == upperHalfWhereNoArgumentIsRead; }
    static constexpr bool endsItsTailCalls(uint64_t word) { return word >> endsItsTailCallsBit & 1; }
};

static_assert(ClosureWord::functionShift == 32 && ClosureWord::firstReservedFunction <= (ClosureWord::functionMask & shapeBlockMarker));
static constexpr uint32_t upperHalfOfClosureWordWithAllFlags(uint32_t function) { return function | (~ClosureWord::functionMask & ~(1u << (ClosureWord::isNotCallableBit - 32))); }
static_assert(!canPassShapeTest(upperHalfOfClosureWordWithAllFlags(ClosureWord::firstReservedFunction - 1)) && !canPassShapeTest(upperHalfOfClosureWordWithAllFlags((ClosureWord::functionMask & shapeBlockMarker) - 1)));
static_assert(canPassShapeTest(upperHalfOfClosureWordWithAllFlags(ClosureWord::functionMask & shapeBlockMarker)));
static_assert(closureWordMarker == 1u << (ClosureWord::isClosureWordBit - 32) && compiledObjectShapeBit == 1u << (ClosureWord::isNotCallableBit - 32));
static_assert(ClosureWord::numberOfParametersOf(ClosureWord::encode({ 16, 3 }, 7, { })) == 3 && mayBeUpperHalfOfSlimClosureWord(ClosureWord::encodeUpperHalf(3, 7, { })));
static_assert(static_cast<int64_t>(ClosureWord::encode({ 16, 3 }, 7, { })) >= ClosureWord::minWordOfCalleeTaking(3) && static_cast<int64_t>(ClosureWord::encode({ 16, 3 }, 7, { .takesNewTarget = true })) < ClosureWord::minWordOfCalleeTaking(2));
static_assert(static_cast<int64_t>(ClosureWord::encode({ 16, 0 }, 7, { .isNotCallable = true })) < ClosureWord::minWordOfCalleeTaking(ClosureWord::maxNumberOfParameters));
static_assert(static_cast<int64_t>(ClosureWord::encode({ 16, 3 }, 7, { .takesNewTarget = true, .borrowedArguments = 3 })) < ClosureWord::minWordOfCalleeTaking(2) && ClosureWord::borrowedArgumentsOf(ClosureWord::encode({ 16, 3 }, 7, { .borrowedArguments = 2 })) == 2);
static_assert(static_cast<int64_t>(ClosureWord::encode({ 16, 0 }, 7, { .returnsCapture = true })) >= ClosureWord::minWordOfCalleeTaking(0) && ClosureWord::encode({ 16, 0 }, 7, { .returnsCapture = true }) >> ClosureWord::returnsCaptureBit & 1);
static_assert(ClosureWord::endsItsTailCalls(ClosureWord::encode({ 16, 3 }, 7, { .endsItsTailCalls = true })) && !ClosureWord::endsItsTailCalls(ClosureWord::encode({ 16, 3 }, 7, { .takesNewTarget = true, .borrowedArguments = 3 })));
static_assert(static_cast<int64_t>(ClosureWord::encode({ 16, 3 }, 7, { .takesNewTarget = true, .endsItsTailCalls = true })) < ClosureWord::minWordOfCalleeTaking(2));
static_assert(ClosureWord::readsNoArgument(ClosureWord::encode({ 16, 0 }, 7, { .borrowedArguments = 1, .returnsCapture = true })) && !ClosureWord::readsNoArgument(ClosureWord::encode({ 16, 0 }, 7, { .returnsCapture = true })) && !ClosureWord::readsNoArgument(ClosureWord::encode({ 16, 1 }, 7, { .borrowedArguments = 1 })) && !ClosureWord::readsNoArgument(ClosureWord::encode({ 16, 0 }, 7, { .isNotCallable = true, .borrowedArguments = 1 })));
static_assert(offsetOfSlimClosureWord + static_cast<ptrdiff_t>(sizeof(uint32_t)) == offsetOfShapeWord);

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
