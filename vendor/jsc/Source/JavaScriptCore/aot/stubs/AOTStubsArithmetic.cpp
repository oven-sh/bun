/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStubsArithmetic.h"
#include "AOTDoubleStringCache.h"

#if ENABLE(AOT)

#include "AOTRuntimeTable.h"
#include "AOTSlotRepresentation.h"
#include "AOTStubHelpers.h"
#include "AOTStubRegisters.h"
#include "AOTStubsOperations.h"
#include "AOTStubsStrings.h"
#include "AOTStubsValues.h"
#include "JSCJSValueInlines.h"
#include "JSString.h"
#include "JSBigInt.h"
#include "NumericStrings.h"
#include "PureNaN.h"
#include <bit>
#include <limits>

namespace JSC { namespace AOT {

struct BinaryOperationShape {
    BinaryOperator operation;
    bool isAfterInt32Check;
};

static constexpr BinaryOperationShape shapeOfBinaryOperation(uint8_t form)
{
    if (form < numberOfBinaryOperators)
        return { static_cast<BinaryOperator>(form), false };
    form -= numberOfBinaryOperators;
    form += form >= static_cast<uint8_t>(BinaryOperator::Div);
    form += form >= static_cast<uint8_t>(BinaryOperator::Mod);
    return { static_cast<BinaryOperator>(form), true };
}

static_assert([] {
    for (uint8_t form = 0; form < descriptorOf(StubFamily::BinaryOperation).numberOfForms; ++form) {
        BinaryOperationShape shape = shapeOfBinaryOperation(form);
        if (binaryOperationForm(shape.operation, shape.isAfterInt32Check) != form)
            return false;
    }
    return true;
}());
static constexpr bool answersInFlags(StubKey key)
{
    auto [operation, isAfterInt32Check] = shapeOfBinaryOperation(key.form());
    return isAfterInt32Check && isComparison(operation);
}

static_assert(binaryOperationForm(BinaryOperator::GreaterEq, true) + 1 == descriptorOf(StubFamily::BinaryOperation).numberOfForms);
static_assert(static_cast<uint8_t>(UnaryOperationForm::ToString) + 1 == descriptorOf(StubFamily::UnaryOperation).numberOfForms);

static constexpr Entry binaryOperations[numberOfBinaryOperators] = {
    Entry::operationAOTValueAdd, Entry::operationAOTValueSub, Entry::operationAOTValueMul, Entry::operationAOTValueDiv,
    Entry::operationAOTValueBitAnd, Entry::operationAOTValueBitOr, Entry::operationAOTValueBitXor,
    Entry::operationAOTValueLShift, Entry::operationAOTValueRShift, Entry::operationAOTValueURShift, Entry::operationAOTValueMod,
    Entry::operationAOTCompareLess, Entry::operationAOTCompareLessEq, Entry::operationAOTCompareGreater, Entry::operationAOTCompareGreaterEq,
};

struct Comparison {
    CCallHelpers::RelationalCondition ofIntegers;
    CCallHelpers::DoubleCondition ofDoubles;
    bool holdsForLess;
    bool holdsForEqual;
    bool holdsForGreater;
};

static const Comparison& comparisonOf(BinaryOperator operation)
{
    static constexpr Comparison comparisons[] = {
        { CCallHelpers::LessThan, CCallHelpers::DoubleLessThanAndOrdered, true, false, false },
        { CCallHelpers::LessThanOrEqual, CCallHelpers::DoubleLessThanOrEqualAndOrdered, true, true, false },
        { CCallHelpers::GreaterThan, CCallHelpers::DoubleGreaterThanAndOrdered, false, false, true },
        { CCallHelpers::GreaterThanOrEqual, CCallHelpers::DoubleGreaterThanOrEqualAndOrdered, false, true, true },
    };
    RELEASE_ASSERT(isComparison(operation));
    return comparisons[static_cast<uint8_t>(operation) - static_cast<uint8_t>(BinaryOperator::Less)];
}

static void returnRelationResult(StubAssembler& jit, GPRReg answer)
{
    if (answersInFlags(jit.key()))
        return jit.returnFlags32(CCallHelpers::Equal, answer, TrustedImm32(1));
    jit.returnToCaller();
}

static void returnConstantOfRelation(StubAssembler& jit, bool answer)
{
    if (answersInFlags(jit.key()))
        return jit.returnFlagsConstant(answer);
    returnResult(jit, TrustedImm32(answer));
}

struct BinaryRegisters {
    GPRReg left;
    GPRReg right;
    GPRReg first;
    GPRReg second;
    GPRReg scratch;
    FPRReg leftNumber;
    FPRReg rightNumber;
};

static void boxInt32AndReturn(StubAssembler& jit, GPRReg int32, GPRReg result)
{
    boxInt32(jit, int32, result);
    jit.returnToCaller();
}

static void boxResultOfBitsAndReturn(StubAssembler& jit, GPRReg int32, GPRReg result)
{
    boxInt32(jit, int32, result);
    if (leavesTestOfResultInFlags(jit.key()))
        jit.testOnFlags32(result);
    jit.returnToCaller();
}

static void boxResultOfArithmeticAndReturn(StubAssembler& jit, FPRReg number, FPRReg scratchNumber, GPRReg scratch, GPRReg result)
{
    JumpList notInt32;
#if CPU(X86_64)
    constexpr int32_t bitsThatNoInt32Sets = (1 << 22) - 1;
    ASSERT(noOverlap(result, scratch));
    jit.moveDoubleTo64(number, result);
    notInt32.append(jit.branchTest32(CCallHelpers::NonZero, result, TrustedImm32(bitsThatNoInt32Sets)));
#endif
    branchIfNotExactInt32(jit, number, scratch, notInt32, scratchNumber);
    boxInt32AndReturn(jit, scratch, result);
    notInt32.link(&jit);
#if CPU(X86_64)
    boxDoubleBits(jit, PureDoubleBits::resultOfArithmeticOnBoxedNumbers(result));
#else
    boxDouble(jit, PureDouble::resultOfArithmeticOnBoxedNumbers(number), result);
#endif
    jit.returnToCaller();
}

static void emitOnBits(StubAssembler& jit, BinaryOperator operation, GPRReg left, GPRReg right, GPRReg result)
{
    switch (operation) {
    case BinaryOperator::BitAnd:
        return jit.and32(left, right, result);
    case BinaryOperator::BitOr:
        return jit.or32(left, right, result);
    case BinaryOperator::BitXor:
        return jit.xor32(left, right, result);
    case BinaryOperator::LShift:
        return jit.lshift32(left, right, result);
    case BinaryOperator::RShift:
        return jit.rshift32(left, right, result);
    case BinaryOperator::URShift:
        return jit.urshift32(left, right, result);
    case BinaryOperator::Add:
    case BinaryOperator::Sub:
    case BinaryOperator::Mul:
    case BinaryOperator::Div:
    case BinaryOperator::Mod:
    case BinaryOperator::Less:
    case BinaryOperator::LessEq:
    case BinaryOperator::Greater:
    case BinaryOperator::GreaterEq:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static void emitOnDoubles(StubAssembler& jit, BinaryOperator operation, FPRReg left, FPRReg right)
{
    switch (operation) {
    case BinaryOperator::Add:
        return jit.addDouble(left, right, left);
    case BinaryOperator::Sub:
        return jit.subDouble(left, right, left);
    case BinaryOperator::Mul:
        return jit.mulDouble(left, right, left);
    case BinaryOperator::Div:
        return jit.divDouble(left, right, left);
    case BinaryOperator::Mod:
        static_assert(FPRInfo::fpRegT0 == FPRInfo::argumentFPR0 && FPRInfo::fpRegT1 == FPRInfo::argumentFPR1 && FPRInfo::fpRegT0 == FPRInfo::returnValueFPR);
        RELEASE_ASSERT(left == FPRInfo::fpRegT0 && right == FPRInfo::fpRegT1);
        return jit.callLeaf(Entry::operationAOTFmod);
    case BinaryOperator::BitAnd:
    case BinaryOperator::BitOr:
    case BinaryOperator::BitXor:
    case BinaryOperator::LShift:
    case BinaryOperator::RShift:
    case BinaryOperator::URShift:
    case BinaryOperator::Less:
    case BinaryOperator::LessEq:
    case BinaryOperator::Greater:
    case BinaryOperator::GreaterEq:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static GPRReg emitInt32RemainderInRegister(StubAssembler& jit, const BinaryRegisters& registers, JumpList& slow)
{
    slow.append(jit.branch32(CCallHelpers::LessThan, registers.left, TrustedImm32(0)));
    slow.append(jit.branch32(CCallHelpers::LessThanOrEqual, registers.right, TrustedImm32(0)));
#if CPU(X86_64)
    static_assert(gprOf(StubRegister::R0) == X86Registers::eax && gprOf(StubRegister::A2) == X86Registers::edx);
    const GPRReg remainder = jit.allocateScratch(StubRegister::A2);
    jit.x86ConvertToDoubleWord32();
    jit.x86Div32(registers.right);
    return remainder;
#else
    jit.div32(registers.left, registers.right, registers.scratch);
    jit.multiplySub32(registers.scratch, registers.right, registers.left, registers.scratch);
    return registers.scratch;
#endif
}

static void emitInt32Remainder(StubAssembler& jit, const BinaryRegisters& registers, JumpList& slow)
{
    boxInt32AndReturn(jit, emitInt32RemainderInRegister(jit, registers, slow), registers.left);
}

static void emitInt32Case(StubAssembler& jit, const BinaryRegisters& registers, BinaryOperator operation, JumpList& slow)
{
    const GPRReg left = registers.left;
    const GPRReg right = registers.right;
    if (operation == BinaryOperator::Mod)
        return emitInt32Remainder(jit, registers, slow);
    if (isComparison(operation)) {
        jit.compare32(comparisonOf(operation).ofIntegers, left, right, left);
        jit.returnToCaller();
        return;
    }

    const GPRReg result = isX86_64() ? left : registers.scratch;
    const bool savesLeft = isX86_64() && (operation == BinaryOperator::Mul || operation == BinaryOperator::URShift);
    JumpList fails;
    if (savesLeft)
        jit.move(left, registers.scratch);
    switch (operation) {
    case BinaryOperator::Add:
        fails.append(jit.branchAdd32(CCallHelpers::Overflow, left, right, result));
        break;
    case BinaryOperator::Sub:
        fails.append(jit.branchSub32(CCallHelpers::Overflow, left, right, result));
        break;
    case BinaryOperator::Mul:
        fails.append(jit.branchMul32(CCallHelpers::Overflow, left, right, result));
        fails.append(jit.branchTest32(CCallHelpers::Zero, result));
        break;
    case BinaryOperator::BitAnd:
    case BinaryOperator::BitOr:
    case BinaryOperator::BitXor:
    case BinaryOperator::LShift:
    case BinaryOperator::RShift:
    case BinaryOperator::URShift:
        emitOnBits(jit, operation, left, right, result);
        if (operation == BinaryOperator::URShift)
            fails.append(jit.branch32(CCallHelpers::LessThan, result, TrustedImm32(0)));
        break;
    case BinaryOperator::Div:
    case BinaryOperator::Mod:
    case BinaryOperator::Less:
    case BinaryOperator::LessEq:
    case BinaryOperator::Greater:
    case BinaryOperator::GreaterEq:
        RELEASE_ASSERT_NOT_REACHED();
    }
    boxInt32AndReturn(jit, result, left);
    if (!isX86_64() || fails.empty()) {
        slow.append(fails);
        return;
    }
    fails.link(&jit);
    if (savesLeft)
        jit.move(registers.scratch, left);
    else {
        operation == BinaryOperator::Add ? jit.sub32(right, left) : jit.add32(right, left);
        boxInt32(jit, left, left);
    }
    slow.append(jit.jump());
}

static void convertWhatIsNeitherCellNorNumber(StubAssembler& jit, GPRReg value, GPRReg scratch, FPRReg result)
{
    Jump isUndefined = jit.branch64(CCallHelpers::Equal, value, TrustedImm32(JSValue::ValueUndefined));
    jit.compare64(CCallHelpers::Equal, value, TrustedImm32(JSValue::ValueTrue), scratch);
    jit.convertInt32ToDouble(scratch, result);
    Jump isConverted = jit.jump();
    isUndefined.link(&jit);
    jit.move(TrustedImm64(std::bit_cast<int64_t>(PNaN)), scratch);
    jit.move64ToDouble(scratch, result);
    isConverted.link(&jit);
}

static void convertWhatIsNoCell(StubAssembler& jit, GPRReg value, GPRReg scratch, FPRReg result)
{
    Jump isNoNumber = jit.branchTest64(CCallHelpers::Zero, value, numberTag);
    toDouble(jit, value, scratch, result);
    Jump isConverted = jit.jump();
    isNoNumber.link(&jit);
    convertWhatIsNeitherCellNorNumber(jit, value, scratch, result);
    isConverted.link(&jit);
}

static bool hasWayOfTwoTexts(BinaryOperator operation)
{
    return operation == BinaryOperator::Add || isComparison(operation);
}

template<typename Finish>
static Label emitWaysToDoubles(StubAssembler& jit, const BinaryRegisters& registers, JumpList& leftIsNoInt32, bool convertsWhatIsNoCell, JumpList& slow, const Finish& finish)
{
    const GPRReg left = registers.left;
    const GPRReg right = registers.right;
    const bool leftWasAsked = !leftIsNoInt32.empty();
    JumpList leftIsInt32BesideAnything;
    JumpList leftIsInt32BesideNumber;
    if (leftWasAsked) {
        leftIsInt32BesideAnything.append(jit.branch64(CCallHelpers::AboveOrEqual, left, numberTag));
        leftIsNoInt32.link(&jit);
    }
    Jump leftIsNoNumber = jit.branchTest64(CCallHelpers::Zero, left, numberTag);
    JumpList rightIsNoNumber;
    rightIsNoNumber.append(jit.branchTest64(CCallHelpers::Zero, right, numberTag));
    if (!leftWasAsked)
        leftIsInt32BesideNumber.append(jit.branch64(CCallHelpers::AboveOrEqual, left, numberTag));
    Jump rightIsInt32 = jit.branch64(CCallHelpers::AboveOrEqual, right, numberTag);
    unboxDouble(jit, left, left, registers.leftNumber);
    unboxDouble(jit, right, right, registers.rightNumber);
    Label bothAreConverted = jit.label();
    finish();

    rightIsInt32.link(&jit);
    unboxDouble(jit, left, left, registers.leftNumber);
    jit.convertInt32ToDouble(right, registers.rightNumber);
    finish();

    leftIsInt32BesideAnything.link(&jit);
    if (leftWasAsked)
        rightIsNoNumber.append(jit.branchTest64(CCallHelpers::Zero, right, numberTag));
    leftIsInt32BesideNumber.link(&jit);
    jit.convertInt32ToDouble(left, registers.leftNumber);
    Jump bothAreInt32 = jit.branch64(CCallHelpers::AboveOrEqual, right, numberTag);
    unboxDouble(jit, right, right, registers.rightNumber);
    finish();
    bothAreInt32.link(&jit);
    jit.convertInt32ToDouble(right, registers.rightNumber);
    finish();

    if (!convertsWhatIsNoCell) {
        slow.append(leftIsNoNumber);
        slow.append(rightIsNoNumber);
        return bothAreConverted;
    }
    leftIsNoNumber.link(&jit);
    slow.append(jit.branchIfCell(left));
    convertWhatIsNeitherCellNorNumber(jit, left, registers.scratch, registers.leftNumber);
    Jump rightIsNoNumberBehindLeft = jit.branchTest64(CCallHelpers::Zero, right, numberTag);
    toDouble(jit, right, registers.scratch, registers.rightNumber);
    finish();
    rightIsNoNumber.link(&jit);
    toDouble(jit, left, registers.scratch, registers.leftNumber);
    rightIsNoNumberBehindLeft.link(&jit);
    slow.append(jit.branchIfCell(right));
    convertWhatIsNeitherCellNorNumber(jit, right, registers.scratch, registers.rightNumber);
    finish();
    return bothAreConverted;
}

static void emitDoubleCaseThatConverts(StubAssembler& jit, const BinaryRegisters& registers, BinaryOperator operation, JumpList& leftIsNoInt32, JumpList& slow)
{
    emitWaysToDoubles(jit, registers, leftIsNoInt32, true, slow, [&] {
        emitOnDoubles(jit, operation, registers.leftNumber, registers.rightNumber);
        boxResultOfArithmeticAndReturn(jit, registers.leftNumber, registers.rightNumber, registers.scratch, registers.left);
    });
}

static Label emitDoubleCase(StubAssembler& jit, const BinaryRegisters& registers, BinaryOperator operation, JumpList& leftIsNoInt32, JumpList& slow)
{
    return emitWaysToDoubles(jit, registers, leftIsNoInt32, false, slow, [&] {
        if (isComparison(operation)) {
            jit.compareDouble(comparisonOf(operation).ofDoubles, registers.leftNumber, registers.rightNumber, registers.left);
            returnRelationResult(jit, registers.left);
            return;
        }
        emitOnDoubles(jit, operation, registers.leftNumber, registers.rightNumber);
        boxResultOfArithmeticAndReturn(jit, registers.leftNumber, registers.rightNumber, registers.scratch, registers.left);
    });
}

static void emitDoubleToInt32(StubAssembler& jit, FPRReg number, GPRReg result, JumpList& isOutsideInt64)
{
#if CPU(ARM64)
    if (jit.supportsDoubleToInt32ConversionUsingJavaScriptSemantics()) {
        jit.convertDoubleToInt32UsingJavaScriptSemantics(number, result);
        return;
    }
#endif
    isOutsideInt64.append(jit.branchTruncateDoubleToInt32ViaInt64(number, result));
}

static void emitToInt32(StubAssembler& jit, const BinaryRegisters& registers, GPRReg value, GPRReg result, JumpList& slow)
{
    jit.move(value, result);
    Jump isInt32 = jit.branch64(CCallHelpers::AboveOrEqual, value, numberTag);
    Jump notNumber = jit.branchTest64(CCallHelpers::Zero, value, numberTag);
    unboxDouble(jit, value, registers.scratch, registers.leftNumber);
    emitDoubleToInt32(jit, registers.leftNumber, result, slow);
    Jump isTruncated = jit.jump();
    notNumber.link(&jit);
    slow.append(jit.branchIfCell(value));
    jit.compare64(CCallHelpers::Equal, value, TrustedImm32(JSValue::ValueTrue), result);
    isTruncated.link(&jit);
    isInt32.link(&jit);
}

static void emitBitCase(StubAssembler& jit, const BinaryRegisters& registers, BinaryOperator operation, JumpList& slow)
{
    const GPRReg scratch = registers.scratch;
    emitToInt32(jit, registers, registers.left, registers.first, slow);
    emitToInt32(jit, registers, registers.right, registers.second, slow);
    emitOnBits(jit, operation, registers.first, registers.second, scratch);
    if (operation == BinaryOperator::URShift) {
        Jump fitsInt32 = jit.branch32(CCallHelpers::GreaterThanOrEqual, scratch, TrustedImm32(0));
        jit.zeroExtend32ToWord(scratch, scratch);
        boxDouble(jit, PureDouble::convertInt64(jit, scratch, registers.leftNumber), registers.left);
        jit.returnToCaller();
        fitsInt32.link(&jit);
    }
    boxResultOfBitsAndReturn(jit, scratch, registers.left);
}

static void emitStringOrder(StubAssembler& jit, const BinaryRegisters& registers, BinaryOperator operation)
{
    const auto [left, right, first, second, scratch, leftNumber, rightNumber] = registers;
    const Comparison& comparison = comparisonOf(operation);

    JumpList isLeftToOperation;
    isLeftToOperation.append(jit.branchIfNotCell(left));
    isLeftToOperation.append(jit.branchIfNotCell(right));
    isLeftToOperation.append(jit.branchIfNotString(left));
    isLeftToOperation.append(jit.branchIfNotString(right));
    jit.loadPtr(Address(left, JSString::offsetOfValue()), first);
    jit.loadPtr(Address(right, JSString::offsetOfValue()), second);
    JumpList oneIsRope;
    oneIsRope.append(jit.branchIfRopeStringImpl(first));
    oneIsRope.append(jit.branchIfRopeStringImpl(second));

    JumpList needsLeaf;
    JumpList isLess;
    JumpList isEqual;
    RELEASE_ASSERT(answersInFlags(jit.key()) || left == jit.result());
    branchOnOrderOfFlatStrings(jit, { left, right, first, second, scratch, jit.allocateScratch(StubRegister::T12), jit.allocateScratch(StubRegister::T14) }, needsLeaf, isLess, isEqual);
    returnConstantOfRelation(jit, comparison.holdsForGreater);
    isLess.link(&jit);
    returnConstantOfRelation(jit, comparison.holdsForLess);
    isEqual.link(&jit);
    returnConstantOfRelation(jit, comparison.holdsForEqual);

    needsLeaf.link(&jit);
    const GPRReg firstArgument = jit.reuseScratch(StubRegister::A0);
    const GPRReg secondArgument = jit.clobberOperand(1);
    RELEASE_ASSERT(firstArgument == leafArgumentGPR(0) && secondArgument == leafArgumentGPR(1));
    RELEASE_ASSERT(noOverlap(first, second, firstArgument, secondArgument));
    jit.move(first, firstArgument);
    jit.move(second, secondArgument);
    jit.callLeaf(Entry::operationAOTCompareStringImpls);
    jit.compare64(comparison.ofIntegers, GPRInfo::returnValueGPR, TrustedImm32(0), left);
    returnRelationResult(jit, left);

    oneIsRope.link(&jit);
    const GPRReg order = scratch;
    RELEASE_ASSERT(right == secondArgument && noOverlap(order, left, right));
    jit.preserving({ left, right }, [&] {
        jit.move(left, firstArgument);
        jit.callLeaf(Entry::operationAOTCompareStringsInPlace, 2 * sizeof(CPURegister));
        jit.move(GPRInfo::returnValueGPR, order);
    });
    isLeftToOperation.append(jit.branch64(CCallHelpers::Equal, order, TrustedImm32(cannotCompareInline)));
    jit.compare64(comparison.ofIntegers, order, TrustedImm32(0), left);
    returnRelationResult(jit, left);

    isLeftToOperation.link(&jit);
}

static void emitBigIntOrder(StubAssembler& jit, const BinaryRegisters& registers, BinaryOperator operation)
{
    const auto [left, right, first, second, scratch, leftNumber, rightNumber] = registers;
    const Comparison& comparison = comparisonOf(operation);
    const TrustedImm32 sign(TypeInfoPerCellBit);

    JumpList isLeftToOperation;
    isLeftToOperation.append(jit.branchIfNotCell(left));
    isLeftToOperation.append(jit.branchIfNotCell(right));
    isLeftToOperation.append(jit.branchIfNotHeapBigInt(left));
    isLeftToOperation.append(jit.branchIfNotHeapBigInt(right));
    JumpList isLess;
    JumpList isEqual;
    JumpList isGreater;
    Jump leftIsNegative = jit.branchTest8(CCallHelpers::NonZero, Address(left, JSCell::typeInfoFlagsOffset()), sign);
    isGreater.append(jit.branchTest8(CCallHelpers::NonZero, Address(right, JSCell::typeInfoFlagsOffset()), sign));
    jit.load32(Address(left, JSBigInt::offsetOfLength()), first);
    jit.load32(Address(right, JSBigInt::offsetOfLength()), second);
    isGreater.append(jit.branch32(CCallHelpers::Above, first, second));
    isLess.append(jit.branch32(CCallHelpers::Below, first, second));
    isEqual.append(jit.branchTest32(CCallHelpers::Zero, first));
    constexpr ptrdiff_t previousDigitOffset = JSBigInt::offsetOfData() - sizeof(JSBigInt::Digit);
    static_assert(sizeof(JSBigInt::Digit) == 8);
    jit.load64(BaseIndex(left, first, CCallHelpers::TimesEight, previousDigitOffset), scratch);
    jit.load64(BaseIndex(right, first, CCallHelpers::TimesEight, previousDigitOffset), second);
    isLess.append(jit.branch64(CCallHelpers::Below, scratch, second));
    isGreater.append(jit.branch64(CCallHelpers::Above, scratch, second));
    isLeftToOperation.append(jit.branch32(CCallHelpers::NotEqual, first, TrustedImm32(1)));
    isEqual.link(&jit);
    returnConstantOfRelation(jit, comparison.holdsForEqual);
    isGreater.link(&jit);
    returnConstantOfRelation(jit, comparison.holdsForGreater);
    leftIsNegative.link(&jit);
    isLeftToOperation.append(jit.branchTest8(CCallHelpers::NonZero, Address(right, JSCell::typeInfoFlagsOffset()), sign));
    isLess.link(&jit);
    returnConstantOfRelation(jit, comparison.holdsForLess);
    isLeftToOperation.link(&jit);
}

static void emitBigIntNumberComparison(StubAssembler& jit, const BinaryRegisters& registers, BinaryOperator operation)
{
    const auto [left, right, first, second, scratch, leftNumber, rightNumber] = registers;
    const Comparison& comparison = comparisonOf(operation);
    constexpr int32_t bitsOfExactInteger = 53;

    JumpList isLeftToOperation;
    auto loadInteger = [&](GPRReg bigInt, GPRReg integer) {
        isLeftToOperation.append(jit.branchIfNotHeapBigInt(bigInt));
        jit.load32(Address(bigInt, JSBigInt::offsetOfLength()), integer);
        Jump isZero = jit.branchTest32(CCallHelpers::Zero, integer);
        isLeftToOperation.append(jit.branch32(CCallHelpers::NotEqual, integer, TrustedImm32(1)));
        jit.load64(Address(bigInt, JSBigInt::offsetOfData()), integer);
        jit.move(integer, scratch);
        jit.urshift64(TrustedImm32(bitsOfExactInteger), scratch);
        isLeftToOperation.append(jit.branchTest64(CCallHelpers::NonZero, scratch));
        Jump isNotNegative = jit.branchTest8(CCallHelpers::Zero, Address(bigInt, JSCell::typeInfoFlagsOffset()), TrustedImm32(TypeInfoPerCellBit));
        jit.neg64(integer);
        isNotNegative.link(&jit);
        isZero.link(&jit);
    };
    auto compareIntegers = [&] {
        jit.compare64(comparison.ofIntegers, first, second, left);
        returnRelationResult(jit, left);
    };
    auto compareDoubles = [&] {
        jit.compareDouble(comparison.ofDoubles, leftNumber, rightNumber, left);
        returnRelationResult(jit, left);
    };

    JumpList leftIsNoCell;
    leftIsNoCell.append(jit.branchIfNotCell(left));
    isLeftToOperation.append(jit.branchTest64(CCallHelpers::Zero, right, numberTag));
    loadInteger(left, first);
    Jump rightIsDouble = jit.branch64(CCallHelpers::Below, right, numberTag);
    jit.signExtend32ToPtr(right, second);
    compareIntegers();
    rightIsDouble.link(&jit);
    jit.convertInt64ToDouble(first, leftNumber);
    unboxDouble(jit, right, scratch, rightNumber);
    compareDoubles();

    leftIsNoCell.link(&jit);
    isLeftToOperation.append(jit.branchTest64(CCallHelpers::Zero, left, numberTag));
    isLeftToOperation.append(jit.branchIfNotCell(right));
    loadInteger(right, second);
    Jump leftIsDouble = jit.branch64(CCallHelpers::Below, left, numberTag);
    jit.signExtend32ToPtr(left, first);
    compareIntegers();
    leftIsDouble.link(&jit);
    unboxDouble(jit, left, scratch, leftNumber);
    jit.convertInt64ToDouble(second, rightNumber);
    compareDoubles();
    isLeftToOperation.link(&jit);
}

static void loadStringOfInteger(StubAssembler& jit, GPRReg integer, GPRReg string, GPRReg scratch, JumpList& isOther)
{
    ASSERT(noOverlap(integer, string, scratch));
    isOther.append(jit.branch64(CCallHelpers::Below, integer, numberTag));
    Jump isSmall = jit.branch32(CCallHelpers::Below, integer, TrustedImm32(NumericStrings::cacheSize));
    Jump isFound;
    if (!jit.options().useWideReferences) {
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.integerKeys)), string);
        isOther.append(jit.branchTestPtr(CCallHelpers::Zero, string));
        jit.load64(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.integerKeyMask)), scratch);
        jit.and64(integer, scratch);
        jit.load64(BaseIndex(string, scratch, CCallHelpers::TimesEight), string);
        jit.move(string, scratch);
        jit.urshift64(TrustedImm32(32), scratch);
        isOther.append(jit.branch32(CCallHelpers::NotEqual, scratch, integer));
        jit.zeroExtend32ToWord(string, string);
        isOther.append(jit.branchTest32(CCallHelpers::Zero, string));
        decodeCell32(jit, string, string);
        isFound = jit.jump();
    } else
        isOther.append(jit.jump());

    isSmall.link(&jit);
    static_assert(sizeof(NumericStrings::StringWithJSString) == 16);
    jit.zeroExtend32ToWord(integer, string);
    jit.lshift64(TrustedImm32(4), string);
    jit.addPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.smallIntStrings)), string);
    jit.loadPtr(Address(string, NumericStrings::StringWithJSString::offsetOfJSString()), string);
    isOther.append(jit.branchTestPtr(CCallHelpers::Zero, string));
    if (isFound.isSet())
        isFound.link(&jit);
}

static void returnStringOfOtherPrimitive(StubAssembler& jit, GPRReg value, GPRReg string, GPRReg entry, JumpList& slow)
{
    Jump isNoImmediate = jit.branch64(CCallHelpers::AboveOrEqual, value, TrustedImm32(RealmWords::numberOfImmediates));
    jit.loadPtr(BaseIndex(instanceGPR, value, CCallHelpers::TimesEight, AOT_INSTANCE_OFFSET(realm.stringsOfImmediates)), string);
    slow.append(jit.branchTestPtr(CCallHelpers::Zero, string));
    returnResult(jit, string);

    isNoImmediate.link(&jit);
    slow.append(jit.branch64(CCallHelpers::AboveOrEqual, value, numberTag));
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.doubleStrings)), string);
    slow.append(jit.branchTestPtr(CCallHelpers::Zero, string));
    jit.move(TrustedImm64(static_cast<int64_t>(DoubleStringCache::multiplier)), entry);
    jit.mul64(value, entry);
    jit.urshift64(TrustedImm32(64 - DoubleStringCache::logOfNumberOfEntries), entry);
    jit.lshift64(TrustedImm32(DoubleStringCache::logOfEntrySize), entry);
    jit.addPtr(string, entry);
    slow.append(jit.branch64(CCallHelpers::NotEqual, Address(entry, OBJECT_OFFSETOF(DoubleStringCache::Entry, number)), value));
    jit.loadPtr(Address(entry, OBJECT_OFFSETOF(DoubleStringCache::Entry, string)), value);
    jit.returnToCaller();
}

static void replaceIntegerByString(StubAssembler& jit, GPRReg integer, GPRReg string, GPRReg found, GPRReg scratch, Label addsTwoStrings)
{
    JumpList isOther;
    isOther.append(jit.branchIfNotCell(string));
    isOther.append(jit.branchIfNotString(string));
    loadStringOfInteger(jit, integer, found, scratch, isOther);
    jit.move(found, integer);
    jit.jump().linkTo(addsTwoStrings, &jit);
    isOther.link(&jit);
}

StubSignature signatureOfBinaryOperation(StubKey key)
{
    if (answersInFlags(key))
        return signatureWithFlagsResult({ gprOf(StubRegister::R0), gprOf(StubRegister::A1) }, MacroAssembler::Zero);
    return StubSignature::withGPRResult({ gprOf(StubRegister::R0), gprOf(StubRegister::A1) });
}

static BinaryRegisters takeBinaryRegisters(StubAssembler& jit)
{
    return BinaryRegisters {
        jit.clobberOperand(0),
        jit.clobberOperand(1),
        jit.allocateScratch(StubRegister::T9),
        jit.allocateScratch(StubRegister::T10),
        jit.allocateScratch(StubRegister::T11),
        jit.allocateScratch(FPRInfo::fpRegT0),
        jit.allocateScratch(FPRInfo::fpRegT1),
    };
}

static void replaceNumberOrBigIntWithTruthiness(StubAssembler& jit, GPRReg value)
{
    Jump isInt32 = jit.branch64(CCallHelpers::AboveOrEqual, value, numberTag);
    Jump isDouble = jit.branchTest64(CCallHelpers::NonZero, value, numberTag);
    jit.load32(Address(value, JSBigInt::offsetOfLength()), value);
    isInt32.link(&jit);
    jit.test32(CCallHelpers::NonZero, value, value, value);
    Jump isDone = jit.jump();
    isDouble.link(&jit);
    static_assert(!(JSValue::NumberTag + JSValue::DoubleEncodeOffset));
    jit.add64(numberTag, value);
    jit.lshift64(TrustedImm32(1), value);
    jit.sub64(TrustedImm32(1), value);
    jit.urshift64(TrustedImm32(53), value);
    jit.compare32(CCallHelpers::NotEqual, value, TrustedImm32(0x7ff), value);
    isDone.link(&jit);
}

StubSignature signatureOfRemainderTruth(StubKey) { return StubSignature::withGPRResult({ gprOf(StubRegister::R0), gprOf(StubRegister::A1) }); }

void generateRemainderTruth(StubAssembler& jit)
{
    const BinaryRegisters registers = takeBinaryRegisters(jit);
    RELEASE_ASSERT(registers.left == jit.result());
    checkStubOperands(toBoolean(), { jit.result() });
    JumpList notBothInt32;
    JumpList leftIsNoInt32;
    JumpList slow;

    leftIsNoInt32.append(jit.branch64(CCallHelpers::Below, registers.left, numberTag));
    notBothInt32.append(jit.branch64(CCallHelpers::Below, registers.right, numberTag));
    const GPRReg remainder = emitInt32RemainderInRegister(jit, registers, notBothInt32);
    jit.test32(CCallHelpers::NonZero, remainder, remainder, jit.result());
    jit.returnToCaller();

    jit.goOnAtEveryReturnIn(toBoolean());
    notBothInt32.link(&jit);
    emitDoubleCaseThatConverts(jit, registers, BinaryOperator::Mod, leftIsNoInt32, slow);
    slow.link(&jit);
    jit.goOnAtEveryReturnIn(std::nullopt);
    jit.callOperationAndReturn(binaryOperations[static_cast<uint8_t>(BinaryOperator::Mod)], { .secondArgumentIn = registers.left, .thirdArgumentIn = registers.right }, [&] {
        replaceNumberOrBigIntWithTruthiness(jit, jit.result());
    });
}

void generateBinaryOperation(StubAssembler& jit)
{
    const auto [operation, isAfterInt32Check] = shapeOfBinaryOperation(jit.key().form());
    const BinaryRegisters registers = takeBinaryRegisters(jit);
    JumpList notBothInt32;
    JumpList leftIsNoInt32;
    JumpList slow;

    auto addStrings = [&] {
        jit.allocateScratch(StubRegister::T13);
        JumpList notTwoStrings;
        Label addsTwoStrings = jit.label();
        makeRopeOfTwoValuesAndReturn(jit, registers.left, registers.right, notTwoStrings);
        notTwoStrings.link(&jit);
        replaceIntegerByString(jit, registers.right, registers.left, registers.second, registers.scratch, addsTwoStrings);
        replaceIntegerByString(jit, registers.left, registers.right, registers.second, registers.scratch, addsTwoStrings);
    };
    const bool addsStringsFirst = operation == BinaryOperator::Add && isAfterInt32Check;
    if (addsStringsFirst)
        addStrings();
    if (!isAfterInt32Check && operation != BinaryOperator::Div) {
        leftIsNoInt32.append(jit.branch64(CCallHelpers::Below, registers.left, numberTag));
        notBothInt32.append(jit.branch64(CCallHelpers::Below, registers.right, numberTag));
        emitInt32Case(jit, registers, operation, notBothInt32);
    }
    notBothInt32.link(&jit);
    Label bothAreConverted;
    if (hasWayOfTwoTexts(operation))
        bothAreConverted = emitDoubleCase(jit, registers, operation, leftIsNoInt32, slow);
    else if (hasDoubleCase(operation))
        emitDoubleCaseThatConverts(jit, registers, operation, leftIsNoInt32, slow);
    else {
        leftIsNoInt32.link(&jit);
        emitBitCase(jit, registers, operation, slow);
    }
    slow.link(&jit);
    if (operation == BinaryOperator::Add && !addsStringsFirst)
        addStrings();
    JumpList holdNoCell;
    if (isComparison(operation)) {
        Jump leftIsNoCell = jit.branchIfNotCell(registers.left);
        emitStringOrder(jit, registers, operation);
        emitBigIntOrder(jit, registers, operation);
        Label ordersBigIntAndNumber = jit.label();
        emitBigIntNumberComparison(jit, registers, operation);
        Jump isLeftToConversion = jit.jump();

        leftIsNoCell.link(&jit);
        jit.branchIfCell(registers.right).linkTo(ordersBigIntAndNumber, &jit);
        Jump leftIsUndefined = jit.branch64(CCallHelpers::Equal, registers.left, TrustedImm32(JSValue::ValueUndefined));
        holdNoCell.append(jit.branch64(CCallHelpers::NotEqual, registers.right, TrustedImm32(JSValue::ValueUndefined)));
        leftIsUndefined.link(&jit);
        returnConstantOfRelation(jit, false);
        isLeftToConversion.link(&jit);
    }
    if (hasWayOfTwoTexts(operation)) {
        JumpList isCell;
        isCell.append(jit.branchIfCell(registers.left));
        isCell.append(jit.branchIfCell(registers.right));
        holdNoCell.link(&jit);
        convertWhatIsNoCell(jit, registers.left, registers.scratch, registers.leftNumber);
        convertWhatIsNoCell(jit, registers.right, registers.scratch, registers.rightNumber);
        jit.jump().linkTo(bothAreConverted, &jit);
        isCell.link(&jit);
    }
    const Entry entry = binaryOperations[static_cast<uint8_t>(operation)];
    if (leavesTestOfResultInFlags(jit.key())) {
        jit.callOperationAndReturn(entry, { .secondArgumentIn = registers.left, .thirdArgumentIn = registers.right }, [&] {
            jit.testOnFlags32(jit.result());
        }, SavedRegistersAreRead::ByCallerAlone);
        return;
    }
    if (!answersInFlags(jit.key()))
        return callBinaryOperation(jit, entry);
    jit.callOperationAndReturn(entry, { .secondArgumentIn = registers.left, .thirdArgumentIn = registers.right, .valueDestination = registers.scratch }, [&] {
        jit.compareOnFlags32(registers.scratch, TrustedImm32(1));
    });
}

struct BinaryWithDoubleShape {
    BinaryOperator operation;
    bool numberIsOnRight;
    Entry entry;
};

static constexpr BinaryWithDoubleShape binaryWithDoubleShapes[] = {
    { BinaryOperator::Add, false, Entry::operationAOTAddNumberAndValueAsNumber },
    { BinaryOperator::Mul, false, Entry::operationAOTMulNumberAndValueAsNumber },
    { BinaryOperator::Sub, false, Entry::operationAOTSubNumberAndValueAsNumber },
    { BinaryOperator::Sub, true, Entry::operationAOTSubNumberAndValueAsNumber },
    { BinaryOperator::Div, false, Entry::operationAOTDivNumberAndValueAsNumber },
    { BinaryOperator::Div, true, Entry::operationAOTDivNumberAndValueAsNumber },
};
static_assert(std::size(binaryWithDoubleShapes) == descriptorOf(StubFamily::BinaryWithDouble).numberOfForms);
static_assert([] {
    for (size_t form = 0; form < std::size(binaryWithDoubleShapes); ++form) {
        if (static_cast<size_t>(binaryWithDoubleForm(binaryWithDoubleShapes[form].operation, binaryWithDoubleShapes[form].numberIsOnRight)) != form)
            return false;
    }
    return true;
}());

StubSignature signatureOfBinaryWithDouble(StubKey)
{
    StubSignature signature = StubSignature::withoutResult({ FPRInfo::fpRegT0, gprOf(StubRegister::A1), gprOf(StubRegister::A2) });
    signature.result = StubResult::FPR;
    signature.firstResult = FPRInfo::fpRegT0;
    return signature;
}

void generateBinaryWithDouble(StubAssembler& jit)
{
    static_assert(FPRInfo::fpRegT0 == FPRInfo::argumentFPR0 && FPRInfo::fpRegT0 == FPRInfo::returnValueFPR);
    static_assert(gprOf(StubRegister::A1) == operationArgumentGPR(1) && gprOf(StubRegister::A2) == operationArgumentGPR(2));
    const auto [operation, numberIsOnRight, entry] = binaryWithDoubleShapes[jit.key().form()];
    const FPRReg number = jit.resultFPR();
    const GPRReg value = jit.operand(1);
    const GPRReg scratch = jit.allocateScratch(StubRegister::T11);
    const FPRReg other = jit.allocateScratch(FPRInfo::fpRegT1);
    RELEASE_ASSERT(number == jit.operandFPR(0));

    Jump notNumber = jit.branchTest64(CCallHelpers::Zero, value, numberTag);
    toDouble(jit, value, scratch, other);
    Label isConverted = jit.label();
    if (numberIsOnRight) {
        emitOnDoubles(jit, operation, other, number);
        jit.moveDouble(other, number);
    } else
        emitOnDoubles(jit, operation, number, other);
    jit.returnToCaller();

    notNumber.link(&jit);
    Jump isCell = jit.branchIfCell(value);
    convertWhatIsNeitherCellNorNumber(jit, value, scratch, other);
    jit.jump().linkTo(isConverted, &jit);
    isCell.link(&jit);
    jit.callOperationAndReturn(entry, { .returns = OperationCall::Returns::Double });
}

static void returnNumber(StubAssembler& jit, double number, GPRReg result)
{
    jit.move(TrustedImm64(JSValue::encode(jsNumber(number))), result);
    jit.returnToCaller();
}

static void emitUnaryOnInt32(StubAssembler& jit, UnaryOperationForm form, GPRReg value)
{
    constexpr double pastLargestInt32 = 2147483648.0;
    Jump isZero;
    Jump overflows;
    switch (form) {
    case UnaryOperationForm::Negate:
        isZero = jit.branchTest32(CCallHelpers::Zero, value);
        overflows = jit.branchNeg32(CCallHelpers::Overflow, value);
        break;
    case UnaryOperationForm::Increment:
        overflows = jit.branchAdd32(CCallHelpers::Overflow, TrustedImm32(1), value);
        break;
    case UnaryOperationForm::Decrement:
        overflows = jit.branchSub32(CCallHelpers::Overflow, TrustedImm32(1), value);
        break;
    case UnaryOperationForm::BitNot:
        jit.not32(value);
        break;
    case UnaryOperationForm::ToNumeric:
    case UnaryOperationForm::AddToEmptyString:
    case UnaryOperationForm::ToString:
        RELEASE_ASSERT_NOT_REACHED();
    }
    boxInt32AndReturn(jit, value, value);
    if (isZero.isSet()) {
        isZero.link(&jit);
        returnNumber(jit, -0.0, value);
    }
    if (overflows.isSet()) {
        overflows.link(&jit);
        returnNumber(jit, form == UnaryOperationForm::Decrement ? -pastLargestInt32 - 1 : pastLargestInt32, value);
    }
}

static void emitUnaryOnDouble(StubAssembler& jit, UnaryOperationForm form, GPRReg value, JumpList& slow)
{
    const GPRReg scratch = jit.allocateScratch(StubRegister::T11);
    const FPRReg number = jit.allocateScratch(FPRInfo::fpRegT0);
    const FPRReg other = jit.allocateScratch(FPRInfo::fpRegT1);

    if (form == UnaryOperationForm::Negate)
        jit.xor64(TrustedImm64(std::numeric_limits<int64_t>::min()), value);
    unboxDouble(jit, value, scratch, number);
    if (form == UnaryOperationForm::BitNot) {
        emitDoubleToInt32(jit, number, scratch, slow);
        jit.not32(scratch);
        boxInt32AndReturn(jit, scratch, value);
        return;
    }
    if (form != UnaryOperationForm::Negate) {
        jit.move(TrustedImm32(form == UnaryOperationForm::Increment ? 1 : -1), scratch);
        jit.convertInt32ToDouble(scratch, other);
        jit.addDouble(other, number);
    }
    boxResultOfArithmeticAndReturn(jit, number, other, scratch, value);
}

static void returnNumberOfImmediate(StubAssembler& jit, UnaryOperationForm form, GPRReg value)
{
    struct NumbersOfImmediates {
        double ofZero;
        double ofOne;
    };
    static constexpr NumbersOfImmediates numbers[] = { { -0.0, -1 }, { 1, 2 }, { -1, 0 }, { -1, -2 }, { 0, 1 } };
    static_assert(!static_cast<uint8_t>(UnaryOperationForm::Negate) && static_cast<uint8_t>(UnaryOperationForm::Increment) == 1 && static_cast<uint8_t>(UnaryOperationForm::Decrement) == 2 && static_cast<uint8_t>(UnaryOperationForm::ToNumeric) == 4);
    Jump isUndefined = jit.branch64(CCallHelpers::Equal, value, TrustedImm32(JSValue::ValueUndefined));
    Jump isTrue = jit.branch64(CCallHelpers::Equal, value, TrustedImm32(JSValue::ValueTrue));
    returnNumber(jit, numbers[static_cast<uint8_t>(form)].ofZero, value);
    isTrue.link(&jit);
    returnNumber(jit, numbers[static_cast<uint8_t>(form)].ofOne, value);
    isUndefined.link(&jit);
    returnNumber(jit, PNaN, value);
}

StubSignature signatureOfUnaryOperation(StubKey) { return StubSignature::withGPRResult({ gprOf(StubRegister::R0) }); }

void generateUnaryOperation(StubAssembler& jit)
{
    static constexpr Entry operations[] = { Entry::operationAOTValueNegate, Entry::operationAOTIncrement, Entry::operationAOTDecrement, Entry::operationAOTValueBitNot, Entry::operationAOTToNumeric };
    const UnaryOperationForm form = static_cast<UnaryOperationForm>(jit.key().form());
    const GPRReg value = jit.clobberOperand(0);
    RELEASE_ASSERT(value == jit.result());
    JumpList slow;

    if (form == UnaryOperationForm::AddToEmptyString || form == UnaryOperationForm::ToString) {
        Jump isNotCell = jit.branchIfNotCell(value);
        slow.append(jit.branchIfNotString(value));
        jit.returnToCaller();
        isNotCell.link(&jit);
        const GPRReg string = jit.allocateScratch(StubRegister::T9);
        const GPRReg scratch = jit.allocateScratch(StubRegister::T10);
        JumpList isNoKnownInteger;
        loadStringOfInteger(jit, value, string, scratch, isNoKnownInteger);
        jit.move(string, value);
        jit.returnToCaller();
        isNoKnownInteger.link(&jit);
        returnStringOfOtherPrimitive(jit, value, string, scratch, slow);
        slow.link(&jit);
        if (form == UnaryOperationForm::ToString) {
            jit.callOperationAndReturn(Entry::operationAOTToString, { .saves = OperationCall::Saves::CallerSavedRegisters, .secondArgumentIn = value });
            return;
        }
        const GPRReg emptyString = jit.reuseScratch(StubRegister::T9);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_PREFIX_OFFSET(emptyString)), emptyString);
        jit.callOperationAndReturn(Entry::operationAOTValueAdd, { .saves = OperationCall::Saves::CallerSavedRegisters, .secondArgumentIn = emptyString, .thirdArgumentIn = value });
        return;
    }
    if (form == UnaryOperationForm::ToNumeric) {
        Jump isNoNumber = jit.branchTest64(CCallHelpers::Zero, value, numberTag);
        jit.returnToCaller();
        isNoNumber.link(&jit);
        slow.append(jit.branchIfCell(value));
        returnNumberOfImmediate(jit, form, value);
    } else {
        Jump notInt32 = jit.branch64(CCallHelpers::Below, value, numberTag);
        emitUnaryOnInt32(jit, form, value);
        notInt32.link(&jit);
        if (form == UnaryOperationForm::BitNot) {
            Jump isNumber = jit.branchTest64(CCallHelpers::NonZero, value, numberTag);
            slow.append(jit.branchIfCell(value));
            jit.and32(TrustedImm32(1), value);
            jit.not32(value);
            boxInt32AndReturn(jit, value, value);
            isNumber.link(&jit);
        } else {
            Jump isNumber = jit.branchTest64(CCallHelpers::NonZero, value, numberTag);
            slow.append(jit.branchIfCell(value));
            returnNumberOfImmediate(jit, form, value);
            isNumber.link(&jit);
        }
        emitUnaryOnDouble(jit, form, value, slow);
    }
    slow.link(&jit);
    jit.callOperationAndReturn(operations[jit.key().form()], { .saves = OperationCall::Saves::CallerSavedRegisters, .secondArgumentIn = value });
}

static constexpr bool isInFPR(BoxedNumberForm form) { return form == BoxedNumberForm::Double || form == BoxedNumberForm::OptionalDouble; }

StubSignature signatureOfBoxNumber(StubKey key)
{
    StubSignature signature = StubSignature::withGPRResult({ isInFPR(static_cast<BoxedNumberForm>(key.form())) ? Reg(FPRInfo::argumentFPR0) : Reg(resultGPROfPreservingCall()) });
    signature.firstResult = resultGPROfPreservingCall();
    return signature;
}

static void boxMarkerAndReturn(StubAssembler& jit, GPRReg bitsAndResult, const SlotMarkers& markers)
{
    constexpr unsigned markerShift = 48;
    RELEASE_ASSERT(!(markers.undefined << (64 - markerShift)) && !(markers.null << (64 - markerShift)) && !(markers.absent << (64 - markerShift)));
    auto returnMarker = [&](uint64_t marker) {
        jit.move(TrustedImm64(static_cast<int64_t>(marker)), bitsAndResult);
        jit.returnToCaller();
    };

    jit.urshift64(TrustedImm32(markerShift), bitsAndResult);
    Jump isUndefined = jit.branch32(CCallHelpers::Equal, bitsAndResult, TrustedImm32(static_cast<int32_t>(markers.undefined >> markerShift)));
    Jump isNull = jit.branch32(CCallHelpers::Equal, bitsAndResult, TrustedImm32(static_cast<int32_t>(markers.null >> markerShift)));
    returnMarker(boxedMarkers.absent);
    isUndefined.link(&jit);
    returnMarker(boxedMarkers.undefined);
    isNull.link(&jit);
    returnMarker(boxedMarkers.null);
}

static constexpr bool isNaN(uint64_t bits) { return (bits >> 52 & 0x7ff) == 0x7ff && bits << 12; }
static_assert(isNaN(doubleMarkers.undefined) && isNaN(doubleMarkers.null) && isNaN(doubleMarkers.absent));

void generateBoxNumber(StubAssembler& jit)
{
    const BoxedNumberForm form = static_cast<BoxedNumberForm>(jit.key().form());
    const GPRReg result = jit.result();
    Jump isMarker;

    if (isInFPR(form)) {
        const FPRReg number = jit.operandFPR(0);
        const FPRReg scratch = jit.allocateScratch(FPRInfo::argumentFPR1);
        JumpList isNotInt32;
        branchIfNotExactInt32(jit, number, result, isNotInt32, scratch);
        boxExactInt32(jit, result, result);
        jit.returnToCaller();

        isNotInt32.link(&jit);
        Jump isNaN;
        boxDouble(jit, PureDouble::branchIfNaN(jit, number, isNaN), result);
        jit.returnToCaller();

        isNaN.link(&jit);
        if (form == BoxedNumberForm::OptionalDouble) {
            jit.moveDoubleTo64(number, result);
            isMarker = jit.branch64(CCallHelpers::GreaterThanOrEqual, result, TrustedImm64(static_cast<int64_t>(doubleMarkers.undefined)));
        }
        boxNaN(jit, number, result);
        jit.returnToCaller();
    } else {
        const GPRReg integer = jit.clobberOperand(0);
        const GPRReg low = jit.allocateScratch(StubRegister::T9);
        const FPRReg number = jit.allocateScratch(FPRInfo::argumentFPR0);
        RELEASE_ASSERT(integer == result);
        jit.signExtend32To64(integer, low);
        Jump isNotInt32 = jit.branch64(CCallHelpers::NotEqual, low, integer);
        boxInt32AndReturn(jit, integer, result);

        isNotInt32.link(&jit);
        if (form == BoxedNumberForm::OptionalInteger)
            isMarker = jit.branch64(CCallHelpers::GreaterThanOrEqual, integer, TrustedImm64(static_cast<int64_t>(integerMarkers.undefined)));
        boxDouble(jit, PureDouble::convertInt64(jit, integer, number), result);
        jit.returnToCaller();
    }
    if (isMarker.isSet()) {
        isMarker.link(&jit);
        boxMarkerAndReturn(jit, result, isInFPR(form) ? doubleMarkers : integerMarkers);
    }
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
