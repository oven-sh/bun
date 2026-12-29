/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStubsElements.h"

#if ENABLE(AOT)

#include "AOTArrayAllocationProfile.h"
#include "AOTCellFormat.h"
#include "AOTCompiledStructure.h"
#include "AOTInstance.h"
#include "AOTObjectWords.h"
#include "AOTStubHelpers.h"
#include "AOTStubRegisters.h"
#include "AOTStubsArrays.h"
#include "AOTStubsPropertyExtraProperties.h"
#include "AOTStubsPropertyKeys.h"
#include "AOTStubsPropertyProbes.h"
#include "AOTStubsStrings.h"
#include "AOTStubsValues.h"
#include "Allocator.h"
#include "ArrayConventions.h"
#include "ArrayStorage.h"
#include "Butterfly.h"
#include "CompleteSubspace.h"
#include "DirectArguments.h"
#include "IndexingType.h"
#include "JSArrayBufferView.h"
#include "JSCell.h"
#include "JSGlobalObject.h"
#include "JSObject.h"
#include "JSString.h"
#include "LocalAllocator.h"
#include "MarkedBlock.h"
#include "MarkedSpace.h"
#include "NumericStrings.h"
#include "PureNaN.h"
#include "SmallStrings.h"
#include "SparseArrayValueMap.h"
#include "Structure.h"
#include <bit>
#include <initializer_list>
#include <limits>
#include <optional>
#include <wtf/MathExtras.h>

namespace JSC { namespace AOT {

StubSignature signatureOfShiftArrayStart(StubKey)
{
    return StubSignature::withoutResult({ gprOf(StubRegister::T9) });
}

void generateShiftArrayStart(StubAssembler& jit)
{
    static_assert(Structure::greatestMaxOffsetOutsideRareData + 1 == std::numeric_limits<uint16_t>::max() - 1);
    constexpr ptrdiff_t offsetOfHeader = -static_cast<ptrdiff_t>(sizeof(IndexingHeader));
    constexpr ptrdiff_t offsetOfStartOffset = offsetOfHeader - static_cast<ptrdiff_t>(sizeof(uint64_t));
    constexpr int32_t noProperties = std::numeric_limits<uint16_t>::max() - 1;
    constexpr int64_t oneOfEachLength = int64_t { 1 } << 32 | 1;
    const GPRReg array = jit.operand(0);
    const GPRReg butterfly = jit.allocateScratch(StubRegister::T10);
    const GPRReg word = jit.allocateScratch(StubRegister::T11);
    const GPRReg lengths = jit.allocateScratch(StubRegister::T12);
    JumpList isLeftToOperation;

    isLeftToOperation.append(jit.branchTest8(CCallHelpers::NonZero, Address(instanceGPR, AOT_INSTANCE_OFFSET(mutatorShouldBeFenced))));
    loadStructure(jit, array, word);
    Jump hasNoOffset = jit.branchTest32(CCallHelpers::Zero, Address(word, Structure::bitFieldOffset()), TrustedImm32(static_cast<int32_t>(Structure::s_hasElementsStartOffsetBits)));
    jit.load16(Address(word, Structure::maxOffsetOffset()), word);
    isLeftToOperation.append(jit.branch32(CCallHelpers::NotEqual, word, TrustedImm32(noProperties)));
    jit.loadPtr(Address(array, JSObject::butterflyOffset()), butterfly);
    jit.load64(Address(butterfly, offsetOfHeader), lengths);
    jit.move(TrustedImm64(oneOfEachLength), word);
    jit.sub64(word, lengths);
    jit.load64(Address(butterfly, offsetOfStartOffset), word);
    jit.add64(TrustedImm32(1), word);
    Label hasWords = jit.label();
    jit.store64(word, Address(butterfly, offsetOfHeader));
    jit.store64(lengths, Address(butterfly));
    jit.addPtr(TrustedImm32(sizeof(EncodedJSValue)), butterfly);
    jit.storePtr(butterfly, Address(array, JSObject::butterflyOffset()));
    jit.returnToCaller();

    hasNoOffset.link(&jit);
    constexpr ptrdiff_t offsetOfStructures = AOT_INSTANCE_OFFSET(arrays.structuresAroundFirstShift);
    jit.load32(Address(array, JSCell::structureIDOffset()), word);
    isLeftToOperation.append(jit.branch32(CCallHelpers::NotEqual, word, Address(instanceGPR, offsetOfStructures)));
    isLeftToOperation.append(branchIfBarrierIsNeeded(jit, array, word));
    jit.load32(Address(instanceGPR, offsetOfStructures + sizeof(uint32_t)), word);
    jit.store32(word, Address(array, JSCell::structureIDOffset()));
    jit.loadPtr(Address(array, JSObject::butterflyOffset()), butterfly);
    jit.load64(Address(butterfly, offsetOfHeader), lengths);
    jit.move(TrustedImm64(oneOfEachLength), word);
    jit.sub64(word, lengths);
    jit.move(TrustedImm32(1), word);
    jit.jump().linkTo(hasWords, &jit);

    isLeftToOperation.link(&jit);
    jit.callOperationAndReturn(Entry::operationAOTShiftArrayStart, { .returns = OperationCall::Returns::Void, .saves = OperationCall::Saves::CallerSavedRegisters, .secondArgumentIn = array });
}

StubSignature signatureOfShiftFewElements(StubKey)
{
    return StubSignature::withoutResult({ gprOf(StubRegister::T9) });
}

void generateShiftFewElements(StubAssembler& jit)
{
    constexpr int32_t size = sizeof(EncodedJSValue);
    const bool holdsDoubles = jit.key().form();
    const GPRReg array = jit.operand(0);
    const GPRReg butterfly = jit.allocateScratch(StubRegister::T10);
    const GPRReg last = jit.allocateScratch(StubRegister::T11);
    const GPRReg word = jit.allocateScratch(StubRegister::T12);
    const FPRReg pair = jit.allocateScratch(FPRInfo::fpRegT0);

    jit.loadPtr(Address(array, JSObject::butterflyOffset()), butterfly);
    jit.load32(Address(butterfly, Butterfly::offsetOfPublicLength()), last);
    jit.sub32(TrustedImm32(1), last);
    jit.store32(last, Address(butterfly, Butterfly::offsetOfPublicLength()));
    jit.getEffectiveAddress(BaseIndex(butterfly, last, CCallHelpers::TimesEight), butterfly);
    Jump wasAlone = jit.branchTest32(CCallHelpers::Zero, last);
    jit.neg64(last);
    Jump isEven = jit.branchTest32(CCallHelpers::Zero, last, TrustedImm32(1));
    jit.load64(BaseIndex(butterfly, last, CCallHelpers::TimesEight, size), word);
    jit.store64(word, BaseIndex(butterfly, last, CCallHelpers::TimesEight));
    Jump wereTwo = jit.branchAdd64(CCallHelpers::Zero, TrustedImm32(1), last);
    isEven.link(&jit);
    Label moves = jit.label();
    jit.loadVector(BaseIndex(butterfly, last, CCallHelpers::TimesEight, size), pair);
    jit.storeVector(pair, BaseIndex(butterfly, last, CCallHelpers::TimesEight));
    jit.branchAdd64(CCallHelpers::NonZero, TrustedImm32(2), last).linkTo(moves, &jit);
    wereTwo.link(&jit);
    wasAlone.link(&jit);
    if (holdsDoubles)
        jit.move(TrustedImm64(std::bit_cast<int64_t>(PNaN)), word);
    else
        jit.move(TrustedImm32(0), word);
    jit.store64(word, Address(butterfly));
    jit.returnToCaller();
}

StubSignature signatureOfMoveFewBytes(StubKey)
{
    return StubSignature::withoutResult({ gprOf(StubRegister::A0), gprOf(StubRegister::A1), gprOf(StubRegister::A2) });
}

void generateMoveFewBytes(StubAssembler& jit)
{
    static_assert(maxBytesMovedByStub == 2 * sizeof(uint64_t));
    const GPRReg target = jit.operand(0);
    const GPRReg source = jit.operand(1);
    const GPRReg count = jit.operand(2);
    const GPRReg first = jit.allocateScratch(StubRegister::T9);
    const GPRReg last = jit.allocateScratch(StubRegister::T10);
    auto endOf = [&](GPRReg range, int32_t size) {
        return BaseIndex(range, count, CCallHelpers::TimesOne, -size);
    };

    Jump isUnderEight = jit.branch64(CCallHelpers::Below, count, TrustedImm32(8));
    jit.load64(Address(source), first);
    jit.load64(endOf(source, 8), last);
    jit.store64(first, Address(target));
    jit.store64(last, endOf(target, 8));
    jit.returnToCaller();

    isUnderEight.link(&jit);
    Jump isUnderFour = jit.branch64(CCallHelpers::Below, count, TrustedImm32(4));
    jit.load32(Address(source), first);
    jit.load32(endOf(source, 4), last);
    jit.store32(first, Address(target));
    jit.store32(last, endOf(target, 4));
    jit.returnToCaller();

    isUnderFour.link(&jit);
    Jump isOne = jit.branch64(CCallHelpers::Below, count, TrustedImm32(2));
    jit.load16(Address(source), first);
    jit.load16(endOf(source, 2), last);
    jit.store16(first, Address(target));
    jit.store16(last, endOf(target, 2));
    jit.returnToCaller();

    isOne.link(&jit);
    jit.load8(Address(source), first);
    jit.store8(first, Address(target));
    jit.returnToCaller();
}

struct ElementRegisters {
    GPRReg base;
    GPRReg key;
    GPRReg storage;
    GPRReg index;
    GPRReg type;
    FPRReg number;
};

StubSignature signatureOfGetByVal(StubKey) { return StubSignature::withGPRResult({ gprOf(StubRegister::R0), gprOf(StubRegister::A1) }); }
StubSignature signatureOfGetByValAtIndex(StubKey key) { return signatureOfGetByVal(key); }
StubSignature signatureOfGetByValAskingViewsFirst(StubKey key) { return signatureOfGetByVal(key); }
StubSignature signatureOfGetByValKeepingRegisters(StubKey key) { return signatureOfGetByVal(key); }
StubSignature signatureOfGetByValAtConstantIndex(StubKey key) { return signatureOfGetByVal(key); }
StubSignature signatureOfGetByValExpecting(StubKey key) { return signatureOfGetByVal(key); }
StubSignature signatureOfGetByValAtIndexExpecting(StubKey key) { return signatureOfGetByVal(key); }

StubSignature signatureOfGetByValAtKnownIndex(StubKey) { return StubSignature::withGPRResult({ gprOf(StubRegister::R0) }); }

StubSignature signatureOfPutByVal(StubKey) { return StubSignature::withoutResult({ gprOf(StubRegister::R0), gprOf(StubRegister::A1), gprOf(StubRegister::A2) }); }
StubSignature signatureOfPutByValAtIndex(StubKey key) { return signatureOfPutByVal(key); }
StubSignature signatureOfPutByValAtConstantIndex(StubKey key) { return signatureOfPutByVal(key); }
StubSignature signatureOfPutByValAtKnownIndex(StubKey) { return StubSignature::withoutResult({ gprOf(StubRegister::R0), gprOf(StubRegister::A2) }); }
StubSignature signatureOfPutByValExpecting(StubKey key) { return signatureOfPutByVal(key); }
StubSignature signatureOfPutByValAtIndexExpecting(StubKey key) { return signatureOfPutByVal(key); }

static ElementRegisters allocateElementRegisters(StubAssembler& jit)
{
    ElementRegisters registers;
    registers.base = jit.clobberOperand(0);
    registers.key = jit.clobberOperand(1);
    registers.storage = jit.allocateScratch(StubRegister::T11);
    registers.index = jit.allocateScratch(StubRegister::T12);
    registers.type = jit.allocateScratch(StubRegister::T13);
    registers.number = jit.allocateScratch(FPRInfo::fpRegT0);
    return registers;
}

static Jump branchIfNoView(StubAssembler& jit, const ElementRegisters& registers)
{
    jit.load8(Address(registers.base, JSCell::typeInfoTypeOffset()), registers.type);
    jit.sub32(registers.type, TrustedImm32(FirstTypedArrayType), registers.storage);
    return jit.branch32(CCallHelpers::AboveOrEqual, registers.storage, TrustedImm32(NumberOfTypedArrayTypesExcludingDataView));
}

static void checkTypedArrayAccess(StubAssembler& jit, const ElementRegisters& registers, JumpList& slow, JumpList* isOutside = nullptr, JumpList* isNoTypedArray = nullptr)
{
    (isNoTypedArray ? *isNoTypedArray : slow).append(branchIfNoView(jit, registers));
    slow.append(jit.branchTest8(CCallHelpers::NonZero, Address(registers.base, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
    // A length may exceed 31 bits, so a negative key must not look like an index.
    jit.signExtend32ToPtr(registers.key, registers.index);
    (isOutside ? *isOutside : slow).append(jit.branchPtr(CCallHelpers::AboveOrEqual, registers.index, Address(registers.base, JSArrayBufferView::offsetOfLength())));
    jit.loadPtr(Address(registers.base, JSArrayBufferView::offsetOfVector()), registers.storage);
}

static void returnBoxedInt32(StubAssembler& jit, const ElementRegisters& registers)
{
    boxInt32(jit, registers.storage, jit.result());
    jit.returnToCaller();
}

static void returnBoxedDouble(StubAssembler& jit, const ElementRegisters& registers, PureDouble number, FPRReg numberScratch)
{
    returnBoxedNumber(jit, number, registers.storage, numberScratch, jit.result());
}

static void returnDoubleUnlessHole(StubAssembler& jit, const ElementRegisters& registers, BaseIndex element, FPRReg numberScratch, JumpList& isHole)
{
    returnBoxOfDoubleElement(jit, element, registers.number, registers.storage, registers.type, numberScratch, isHole, jit.result());
}

static void returnValueUnlessHole(StubAssembler& jit, const ElementRegisters& registers, BaseIndex element, JumpList& isHole)
{
    jit.load64(element, registers.storage);
    isHole.append(jit.branchTest64(CCallHelpers::Zero, registers.storage));
    jit.move(registers.storage, jit.result());
    jit.returnToCaller();
}

static void loadExtraPropertiesOfCompiledObject(StubAssembler& jit, const ElementRegisters& registers, JumpList& hasNone, JumpList* noneWereMade = nullptr)
{
    const auto [base, key, extraProperties, index, hiddenWordOffset, number] = registers;

    (noneWereMade ? *noneWereMade : hasNone).append(jit.branchTest32(CCallHelpers::Zero, Address(base, offsetOfOrderWord), TrustedImm32(orderWordHasExtraProperties)));
    loadStructure(jit, base, extraProperties);
    loadExtraPropertiesByStructure(jit, base, extraProperties, hiddenWordOffset, extraProperties, hasNone);
}

static void emitGetByValAtIndexEntry(StubAssembler& jit, const ElementRegisters& registers, FPRReg numberScratch, JumpList& isNeitherStringNorCompiledObject, JumpList& isInsideView)
{
    const auto [base, index, storage, length, shape, number] = registers;
    const BaseIndex element(storage, index, CCallHelpers::TimesEight);
    JumpList notHandled;

    jit.bindEntry(getByVal(true));
    notHandled.append(jit.branchIfNotCell(base));
    jit.load8(Address(base, JSCell::indexingTypeAndMiscOffset()), shape);
    jit.and32(TrustedImm32(IndexingShapeMask), shape);
    Jump isNotContiguous = jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(ContiguousShape));
    Label hasContiguousShape = jit.label();
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    jit.load32(Address(storage, Butterfly::offsetOfPublicLength()), length);
    notHandled.append(jit.branch64(CCallHelpers::AboveOrEqual, index, length));
    returnValueUnlessHole(jit, registers, element, notHandled);

    isNotContiguous.link(&jit);
    Jump hasIndexedStorage = jit.branchTest32(CCallHelpers::NonZero, shape);
    Jump isNotString = jit.branchIfNotString(base);
    jit.loadPtr(Address(base, JSString::offsetOfValue()), storage);
    notHandled.append(jit.branchIfRopeStringImpl(storage));
    jit.load32(Address(storage, StringImpl::lengthMemoryOffset()), length);
    notHandled.append(jit.branch64(CCallHelpers::AboveOrEqual, index, length));
    notHandled.append(jit.branchTest32(CCallHelpers::Zero, Address(storage, StringImpl::hashAndFlagsOffset()), TrustedImm32(StringImpl::flagIs8Bit())));
    jit.loadPtr(Address(storage, StringImpl::dataOffset()), storage);
    jit.load8(BaseIndex(storage, index, CCallHelpers::TimesOne), storage);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(singleCharacterStrings)), length);
    jit.loadPtr(BaseIndex(length, storage, CCallHelpers::TimesEight), jit.result());
    jit.returnToCaller();

    isNotString.link(&jit);
    Jump isNoView = branchIfNoView(jit, registers);
    notHandled.append(jit.branchTest8(CCallHelpers::NonZero, Address(base, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
    notHandled.append(jit.branchPtr(CCallHelpers::AboveOrEqual, index, Address(base, JSArrayBufferView::offsetOfLength())));
    jit.loadPtr(Address(base, JSArrayBufferView::offsetOfVector()), storage);
    Jump hasNoDoubles = jit.branch32(CCallHelpers::NotEqual, registers.type, TrustedImm32(Float64ArrayType));
    jit.loadDouble(element, number);
    returnBoxedDouble(jit, registers, PureDouble::purify(jit, number, number), numberScratch);

    hasNoDoubles.link(&jit);
    jit.move(index, registers.index);
    isInsideView.append(jit.jump());

    isNoView.link(&jit);
    JumpList isNotCompiledObject = branchIfNotCompiledObject(jit, base);
    loadExtraPropertiesOfCompiledObject(jit, registers, notHandled);
    jit.load8(Address(storage, JSCell::indexingTypeAndMiscOffset()), shape);
    jit.and32(TrustedImm32(IndexingShapeMask), shape);
    notHandled.append(jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(ContiguousShape)));
    jit.loadPtr(Address(storage, JSObject::butterflyOffset()), storage);
    jit.load32(Address(storage, Butterfly::offsetOfPublicLength()), length);
    notHandled.append(jit.branch64(CCallHelpers::AboveOrEqual, index, length));
    returnValueUnlessHole(jit, registers, element, notHandled);

    hasIndexedStorage.link(&jit);
    jit.branch32(CCallHelpers::Equal, shape, TrustedImm32(Int32Shape)).linkTo(hasContiguousShape, &jit);
    notHandled.append(jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(DoubleShape)));
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    jit.load32(Address(storage, Butterfly::offsetOfPublicLength()), length);
    notHandled.append(jit.branch64(CCallHelpers::AboveOrEqual, index, length));
    returnDoubleUnlessHole(jit, registers, element, numberScratch, notHandled);

    isNotCompiledObject.link(&jit);
    jit.signExtend32ToPtr(index, storage);
    notHandled.append(jit.branch64(CCallHelpers::NotEqual, index, storage));
    boxInt32(jit, index, index);
    isNeitherStringNorCompiledObject.append(jit.jump());

    notHandled.link(&jit);
    jit.boxInt52(index, index, storage, number);
}

static void loadArrayStorageElementAndReturn(StubAssembler& jit, const ElementRegisters& registers, GPRReg probe, JumpList& isAbsent, JumpList& slow)
{
    const auto [base, key, storage, index, shape, number] = registers;
    const GPRReg owner = shape;
    const GPRReg entry = base;
    JumpList isOutsideVector;
    JumpList isAbsentInMap;

    static_assert(ArrayStorageShape > DoubleShape && ArrayStorageShape > ContiguousShape && SlowPutArrayStorageShape > ArrayStorageShape && SlowPutArrayStorageShape == IndexingShapeMask);
    slow.append(jit.branch32(CCallHelpers::Below, shape, TrustedImm32(ArrayStorageShape)));
    isOutsideVector.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, ArrayStorage::vectorLengthOffset())));
    returnValueUnlessHole(jit, registers, BaseIndex(storage, index, CCallHelpers::TimesEight, ArrayStorage::vectorOffset()), isOutsideVector);

    isOutsideVector.link(&jit);
    slow.append(jit.branch32(CCallHelpers::LessThan, key, TrustedImm32(0)));
    jit.load8(Address(base, JSCell::typeInfoTypeOffset()), storage);
    Jump isArray = jit.branch32(CCallHelpers::Equal, storage, TrustedImm32(ArrayType));
    slow.append(jit.branch32(CCallHelpers::NotEqual, storage, TrustedImm32(FinalObjectType)));
    isArray.link(&jit);
    jit.move(base, owner);
    emitFindSparseElement(jit, { owner, index, entry, probe, storage }, isAbsentInMap);
    Jump isAccessor = jit.branchTest32(CCallHelpers::NonZero, Address(entry, SparseArrayEntry::offsetOfAttributes()), TrustedImm32(static_cast<int32_t>(PropertyAttribute::Accessor)));
    jit.load64(Address(entry, SparseArrayEntry::offsetOfValue()), jit.result());
    jit.returnToCaller();

    isAccessor.link(&jit);
    jit.move(owner, base);
    slow.append(jit.jump());

    isAbsentInMap.link(&jit);
    jit.move(owner, base);
    isAbsent.append(jit.jump());
}

static Label emitAbsentElement(StubAssembler& jit, const ElementRegisters& registers, JumpList& slow, JumpList& isNoArray)
{
    const auto [base, key, structure, index, type, number] = registers;

    isNoArray.append(jit.branchIfNotType(base, ArrayType));
    loadStructure(jit, base, structure);
    slow.append(jit.branchTest32(CCallHelpers::Zero, Address(structure, Structure::bitFieldOffset()), TrustedImm32(Structure::s_hasPristineElementsBits)));
    Jump isName = jit.branch32(CCallHelpers::LessThan, key, TrustedImm32(0));
    Label isAbsent = jit.label();
    jit.move(TrustedImm64(JSValue::ValueUndefined), jit.result());
    jit.returnToCaller();

    isName.link(&jit);
    branchIfHasNamesOrIsNotOfThisRealm(jit, structure, slow);
    jit.jump().linkTo(isAbsent, &jit);
    return isAbsent;
}

static void loadStringCharacterAndReturn(StubAssembler& jit, const ElementRegisters& registers, JumpList& slow, Label isAbsent)
{
    const auto [base, key, storage, index, flags, number] = registers;

    jit.loadPtr(Address(base, JSString::offsetOfValue()), storage);
    Jump isRope = jit.branchIfRopeStringImpl(storage);
    jit.zeroExtend32ToWord(key, index);
    jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, StringImpl::lengthMemoryOffset())).linkTo(isAbsent, &jit);
    jit.load32(Address(storage, StringImpl::hashAndFlagsOffset()), flags);
    jit.loadPtr(Address(storage, StringImpl::dataOffset()), storage);
    Label charactersReady = jit.label();
    Jump is16Bit = jit.branchTest32(CCallHelpers::Zero, flags, TrustedImm32(StringImpl::flagIs8Bit()));
    jit.load8(BaseIndex(storage, index, CCallHelpers::TimesOne), storage);
    Label characterReady = jit.label();
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(singleCharacterStrings)), index);
    jit.loadPtr(BaseIndex(index, storage, CCallHelpers::TimesEight), jit.result());
    jit.returnToCaller();

    is16Bit.link(&jit);
    jit.load16(BaseIndex(storage, index, CCallHelpers::TimesTwo), storage);
    jit.branch32(CCallHelpers::BelowOrEqual, storage, TrustedImm32(maxSingleCharacterString)).linkTo(characterReady, &jit);
    slow.append(jit.jump());

    isRope.link(&jit);
    const GPRReg impl = storage;
    const GPRReg characters = index;
    const GPRReg length = flags;
    loadSubstringCharacters(jit, base, impl, characters, length, slow);
    jit.branch32(CCallHelpers::AboveOrEqual, key, length).linkTo(isAbsent, &jit);
    jit.load32(Address(impl, StringImpl::hashAndFlagsOffset()), flags);
    jit.move(characters, storage);
    jit.zeroExtend32ToWord(key, index);
    jit.jump().linkTo(charactersReady, &jit);
}

static_assert(Int8ArrayType + 1 == Uint8ArrayType && Uint8ArrayType + 1 == Uint8ClampedArrayType && Uint8ClampedArrayType + 1 == Int16ArrayType && Int16ArrayType + 1 == Uint16ArrayType && Uint16ArrayType + 1 == Int32ArrayType && Int32ArrayType + 1 == Uint32ArrayType && Uint32ArrayType < Float32ArrayType && Float32ArrayType + 1 == Float64ArrayType);

static void loadTypedArrayElementAndReturn(StubAssembler& jit, const ElementRegisters& registers, FPRReg numberScratch, JumpList& slow, Label isAbsent, JumpList& isNoView, JumpList& isInsideView)
{
    const auto [base, key, storage, index, type, number] = registers;
    const BaseIndex in8Bits(storage, index, CCallHelpers::TimesOne);
    const BaseIndex in16Bits(storage, index, CCallHelpers::TimesTwo);
    const BaseIndex in32Bits(storage, index, CCallHelpers::TimesFour);
    const BaseIndex in64Bits(storage, index, CCallHelpers::TimesEight);
    JumpList isOutsideTypedArray;

    checkTypedArrayAccess(jit, registers, slow, &isOutsideTypedArray, &isNoView);
    isOutsideTypedArray.linkTo(isAbsent, &jit);
    isInsideView.link(&jit);
    auto returnDouble = [&] {
        returnBoxedDouble(jit, registers, PureDouble::purify(jit, number, number), numberScratch);
    };

    Jump isNotOfUint8s = jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(Uint8ArrayType));
    Label hasUnsignedBytes = jit.label();
    jit.load8(in8Bits, storage);
    returnBoxedInt32(jit, registers);

    isNotOfUint8s.link(&jit);
    Jump hasNoBytes = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint8ClampedArrayType));
    jit.branch32(CCallHelpers::Equal, type, TrustedImm32(Uint8ClampedArrayType)).linkTo(hasUnsignedBytes, &jit);

    jit.load8SignedExtendTo32(in8Bits, storage);
    returnBoxedInt32(jit, registers);

    hasNoBytes.link(&jit);
    Jump hasHalfWords = jit.branch32(CCallHelpers::Below, type, TrustedImm32(Int32ArrayType));
    Jump hasOtherWords = jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(Int32ArrayType));
    jit.load32(in32Bits, storage);
    returnBoxedInt32(jit, registers);

    hasHalfWords.link(&jit);
    Jump hasSignedHalfWords = jit.branch32(CCallHelpers::Equal, type, TrustedImm32(Int16ArrayType));
    jit.load16(in16Bits, storage);
    returnBoxedInt32(jit, registers);

    hasSignedHalfWords.link(&jit);
    jit.load16SignedExtendTo32(in16Bits, storage);
    returnBoxedInt32(jit, registers);

    hasOtherWords.link(&jit);
    Jump hasNoDoubles = jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(Float64ArrayType));
    jit.loadDouble(in64Bits, number);
    returnDouble();

    hasNoDoubles.link(&jit);
    Jump hasNoFloats = jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(Float32ArrayType));
    jit.loadFloat(in32Bits, number);
    jit.convertFloatToDouble(number, number);
    returnDouble();

    hasNoFloats.link(&jit);
    Jump hasUint32s = jit.branch32(CCallHelpers::Equal, type, TrustedImm32(Uint32ArrayType));
    jit.boxInt52(index, key, storage, number);
    slow.append(jit.jump());

    hasUint32s.link(&jit);
    jit.load32(in32Bits, storage);
    Jump isInt32 = jit.branch32(CCallHelpers::GreaterThanOrEqual, storage, TrustedImm32(0));
    returnBoxedDouble(jit, registers, PureDouble::convertInt64(jit, storage, number), numberScratch);
    isInt32.link(&jit);
    returnBoxedInt32(jit, registers);
}

static void answerWhereNoObjectOfChainHasElements(StubAssembler& jit, const ElementRegisters& registers, JumpList& slow, Label isAbsent, JumpList& compiledObjectHasNone, JumpList& lacksOnlyThisElement)
{
    const auto [base, key, structure, object, type, number] = registers;

    slow.append(jit.branchIfNotObject(base));
    slow.append(jit.branch32(CCallHelpers::LessThan, key, TrustedImm32(0)));
    jit.move(base, object);
    Label climbs = jit.label();
    slow.append(jit.branchTest8(CCallHelpers::NonZero, Address(object, JSCell::typeInfoFlagsOffset()), TrustedImm32(OverridesGetPrototype)));
    Jump overridesLookup = jit.branchTest8(CCallHelpers::NonZero, Address(object, JSCell::typeInfoFlagsOffset()), TrustedImm32(OverridesGetOwnPropertySlot));
    Label asksStorage = jit.label();
    slow.append(jit.branchTest8(CCallHelpers::NonZero, Address(object, JSCell::indexingTypeAndMiscOffset()), TrustedImm32(IndexingShapeMask | MayHaveIndexedAccessors)));
    Label hasNoElements = jit.label();
    loadStructure(jit, object, structure);
    jit.load64(Address(structure, Structure::prototypeOffset()), object);
    slow.append(jit.branchTest64(CCallHelpers::Zero, object));
    jit.branchIfCell(object).linkTo(climbs, &jit);
    jit.branch64(CCallHelpers::Equal, object, TrustedImm64(JSValue::ValueNull)).linkTo(isAbsent, &jit);
    slow.append(jit.jump());

    compiledObjectHasNone.link(&jit);
    slow.append(jit.branch32(CCallHelpers::LessThan, key, TrustedImm32(0)));
    jit.move(base, object);
    jit.jump().linkTo(hasNoElements, &jit);

    lacksOnlyThisElement.link(&jit);
    slow.append(jit.branchIfNotType(base, FinalObjectType));
    slow.append(jit.branch32(CCallHelpers::LessThan, key, TrustedImm32(0)));
    slow.append(jit.branchTest8(CCallHelpers::NonZero, Address(base, JSCell::typeInfoFlagsOffset()), TrustedImm32(OverridesGetPrototype | OverridesGetOwnPropertySlot)));
    jit.load8(Address(base, JSCell::indexingTypeAndMiscOffset()), type);
    slow.append(jit.branchTest32(CCallHelpers::NonZero, type, TrustedImm32(MayHaveIndexedAccessors)));
    jit.and32(TrustedImm32(IndexingShapeMask), type);
    slow.append(jit.branch32(CCallHelpers::AboveOrEqual, type, TrustedImm32(ArrayStorageShape)));
    jit.move(base, object);
    jit.jump().linkTo(hasNoElements, &jit);

    overridesLookup.link(&jit);
    Jump isNoCompiledObject = jit.branchIfNotType(object, CompiledObjectType);
    jit.branchTest32(CCallHelpers::Zero, Address(object, offsetOfOrderWord), TrustedImm32(orderWordHasExtraProperties)).linkTo(hasNoElements, &jit);
    slow.append(jit.jump());

    isNoCompiledObject.link(&jit);
    loadStructure(jit, object, structure);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(propertyCaches.infoOfClassPrototypes)), type);
    slow.append(jit.branchPtr(CCallHelpers::NotEqual, Address(structure, Structure::classInfoOffset()), type));
    jit.jump().linkTo(asksStorage, &jit);
}

static void loadCompiledObjectElementAndReturn(StubAssembler& jit, const ElementRegisters& registers, FPRReg numberScratch, GPRReg probe, JumpList& slow, JumpList& isAbsent)
{
    const auto [base, key, storage, index, shape, number] = registers;
    const BaseIndex element(storage, index, CCallHelpers::TimesEight);

    loadExtraPropertiesOfCompiledObject(jit, registers, slow, &isAbsent);
    jit.load8(Address(storage, JSCell::indexingTypeAndMiscOffset()), shape);
    jit.and32(TrustedImm32(IndexingShapeMask), shape);
    jit.loadPtr(Address(storage, JSObject::butterflyOffset()), storage);
    Jump isNotContiguous = jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(ContiguousShape));
    Label holdsValues = jit.label();
    isAbsent.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength())));
    returnValueUnlessHole(jit, registers, element, isAbsent);

    isNotContiguous.link(&jit);
    jit.branch32(CCallHelpers::Equal, shape, TrustedImm32(Int32Shape)).linkTo(holdsValues, &jit);
    Jump isArrayStorage = jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(DoubleShape));
    isAbsent.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength())));
    returnDoubleUnlessHole(jit, registers, element, numberScratch, isAbsent);

    isArrayStorage.link(&jit);
    static_assert(ArrayStorageShape > DoubleShape && ArrayStorageShape > ContiguousShape && SlowPutArrayStorageShape > ArrayStorageShape);
    slow.append(jit.branch32(CCallHelpers::Below, shape, TrustedImm32(ArrayStorageShape)));
    JumpList isOutsideVector;
    isOutsideVector.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, ArrayStorage::vectorLengthOffset())));
    returnValueUnlessHole(jit, registers, BaseIndex(storage, index, CCallHelpers::TimesEight, ArrayStorage::vectorOffset()), isOutsideVector);

    isOutsideVector.link(&jit);
    slow.append(jit.branch32(CCallHelpers::LessThan, key, TrustedImm32(0)));
    loadExtraPropertiesOfCompiledObject(jit, registers, slow);
    const GPRReg owner = shape;
    const GPRReg entry = base;
    JumpList isAbsentInMap;
    jit.move64ToDouble(base, number);
    jit.move(storage, owner);
    emitFindSparseElement(jit, { owner, index, entry, probe, storage }, isAbsentInMap);
    Jump isAccessor = jit.branchTest32(CCallHelpers::NonZero, Address(entry, SparseArrayEntry::offsetOfAttributes()), TrustedImm32(static_cast<int32_t>(PropertyAttribute::Accessor)));
    jit.load64(Address(entry, SparseArrayEntry::offsetOfValue()), jit.result());
    jit.returnToCaller();

    isAccessor.link(&jit);
    jit.moveDoubleTo64(number, base);
    slow.append(jit.jump());

    isAbsentInMap.link(&jit);
    jit.moveDoubleTo64(number, base);
    isAbsent.append(jit.jump());
}

void loadTextOfIndexForTrap(StubAssembler& jit, GPRReg base, GPRReg key, GPRReg storage, GPRReg index, GPRReg text, JumpList& hasNoText)
{
    hasNoText.append(jit.branchIfNotCell(base));
    hasNoText.append(jit.branchIfNotType(base, ProxyObjectType));
    hasNoText.append(jit.branch64(CCallHelpers::Below, key, numberTag));
    loadKeptTextOfIndex(jit, key, storage, index, text, hasNoText);
}

void loadKeptTextOfIndex(StubAssembler& jit, GPRReg key, GPRReg storage, GPRReg index, GPRReg text, JumpList& hasNoText)
{
    static_assert(sizeof(NumericStrings::StringWithJSString) == 2 * sizeof(void*));
    jit.zeroExtend32ToWord(key, index);
    hasNoText.append(jit.branch32(CCallHelpers::AboveOrEqual, index, TrustedImm32(NumericStrings::cacheSize)));
    jit.lshift64(TrustedImm32(1), index);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.smallIntStrings)), storage);
    jit.loadPtr(BaseIndex(storage, index, CCallHelpers::TimesEight, NumericStrings::StringWithJSString::offsetOfJSString()), text);
    hasNoText.append(jit.branchTestPtr(CCallHelpers::Zero, text));
}

void replaceImmediateKeyWithString(StubAssembler& jit, GPRReg key, GPRReg string, JumpList& isNoImmediate)
{
    isNoImmediate.append(jit.branch64(CCallHelpers::AboveOrEqual, key, TrustedImm32(RealmWords::numberOfImmediates)));
    jit.loadPtr(BaseIndex(instanceGPR, key, CCallHelpers::TimesEight, AOT_INSTANCE_OFFSET(realm.stringsOfImmediates)), string);
    isNoImmediate.append(jit.branchTestPtr(CCallHelpers::Zero, string));
    jit.move(string, key);
}

struct PlainArrayBranches {
    Jump isContiguous;
    Jump isInt32;
};

static PlainArrayBranches branchOnPlainArray(StubAssembler& jit, const ElementRegisters& registers, JumpList& notHandled)
{
    const auto [base, index, storage, length, type, number] = registers;

    notHandled.append(jit.branchIfNotCell(base));
    jit.load8(Address(base, JSCell::indexingTypeAndMiscOffset()), type);
    notHandled.append(jit.branchTest32(CCallHelpers::Zero, type));
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    Jump isContiguous = jit.branch32(CCallHelpers::Equal, type, TrustedImm32(ArrayWithContiguous));
    Jump isInt32 = jit.branch32(CCallHelpers::Equal, type, TrustedImm32(ArrayWithInt32));
    notHandled.append(jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(ArrayWithDouble)));
    notHandled.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength())));
    return { isContiguous, isInt32 };
}

static Jump emitGetByValAtConstantIndexEntry(StubAssembler& jit, const ElementRegisters& registers, FPRReg numberScratch)
{
    const auto [base, index, storage, length, type, number] = registers;
    const BaseIndex element(storage, index, CCallHelpers::TimesEight);
    JumpList notHandled;

    jit.bindEntry(getByValAtConstantIndex());
    auto [isContiguous, isInt32] = branchOnPlainArray(jit, registers, notHandled);
    returnDoubleUnlessHole(jit, registers, element, numberScratch, notHandled);

    isContiguous.link(&jit);
    isInt32.link(&jit);
    notHandled.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength())));
    returnValueUnlessHole(jit, registers, element, notHandled);

    notHandled.link(&jit);
    boxInt32(jit, index, index);
    return jit.jump();
}

static Address loadPlainArrayElementAddress(StubAssembler& jit, GPRReg base, GPRReg storage, unsigned index, JumpList& notHandled)
{
    notHandled.append(jit.branchIfNotCell(base));
    notHandled.append(jit.branch8(CCallHelpers::NotEqual, Address(base, JSCell::indexingTypeAndMiscOffset()), TrustedImm32(ArrayWithContiguous)));
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    notHandled.append(jit.branch32(CCallHelpers::BelowOrEqual, Address(storage, Butterfly::offsetOfPublicLength()), TrustedImm32(static_cast<int32_t>(index))));
    return Address(storage, static_cast<int32_t>(index * sizeof(EncodedJSValue)));
}

void generateGetByValAtKnownIndex(StubAssembler& jit)
{
    const unsigned index = jit.key().count();
    const GPRReg base = jit.operand(0);
    const GPRReg key = jit.allocateScratch(StubRegister::A1);
    const GPRReg storage = jit.allocateScratch(StubRegister::T11);
    JumpList notHandled;
    Address element = loadPlainArrayElementAddress(jit, base, storage, index, notHandled);
    jit.load64(element, storage);
    notHandled.append(jit.branchTest64(CCallHelpers::Zero, storage));
    jit.move(storage, jit.result());
    jit.returnToCaller();

    notHandled.link(&jit);
    jit.move(TrustedImm32(static_cast<int32_t>(index)), key);
    checkStubOperands(getByValAtConstantIndex(), { base, key });
    jit.jumpToStub(getByValAtConstantIndex());
}

static void generateGetByVal(StubAssembler& jit, RegistersOfCaller registersOfCaller)
{
    const ElementRegisters registers = allocateElementRegisters(jit);
    const FPRReg numberScratch = jit.allocateScratch(FPRInfo::fpRegT1);
    const GPRReg probe = jit.allocateScratch(StubRegister::A2);
    const auto [base, key, storage, index, shape, number] = registers;
    const BaseIndex element(storage, index, CCallHelpers::TimesEight);
    JumpList slow;
    JumpList absent;

    JumpList isNeitherStringNorCompiledObject;
    JumpList isInsideView;
    JumpList notInt32;
    JumpList isOutsideView;
    JumpList isNoTypedArray;
    Jump isConstantIndex;
    if (registersOfCaller == RegistersOfCaller::AreLost) {
        jit.bindEntry(getByValAskingViewsFirst());
        notInt32.append(jit.branch64(CCallHelpers::Below, key, numberTag));
        slow.append(jit.branchIfNotCell(base));
        checkTypedArrayAccess(jit, registers, slow, &isOutsideView, &isNoTypedArray);
        isInsideView.append(jit.jump());
        emitGetByValAtIndexEntry(jit, registers, numberScratch, isNeitherStringNorCompiledObject, isInsideView);
    } else
        isConstantIndex = emitGetByValAtConstantIndexEntry(jit, registers, numberScratch);
    jit.bindEntry(jit.key());
    notInt32.append(jit.branch64(CCallHelpers::Below, key, numberTag));
    Label indexReady = jit.label();
    if (isConstantIndex.isSet())
        isConstantIndex.linkTo(indexReady, &jit);
    isNoTypedArray.linkTo(indexReady, &jit);
    slow.append(jit.branchIfNotCell(base));
    static_assert(JSObject::butterflyOffset() + sizeof(void*) <= MarkedBlock::atomSize);
    Jump isNoPlainList = jit.branch8(CCallHelpers::NotEqual, Address(base, JSCell::indexingTypeAndMiscOffset()), TrustedImm32(ArrayWithContiguous));
    Label hasContiguousShape = jit.label();
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    jit.zeroExtend32ToWord(key, index);
    absent.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength())));
    returnValueUnlessHole(jit, registers, element, absent);

    isNoPlainList.link(&jit);
    jit.branch8(CCallHelpers::Equal, Address(base, JSCell::indexingTypeAndMiscOffset()), TrustedImm32(ArrayWithInt32)).linkTo(hasContiguousShape, &jit);
    JumpList isNoListOrTypedArray;
    checkTypedArrayAccess(jit, registers, slow, &isOutsideView, &isNoListOrTypedArray);
    isInsideView.append(jit.jump());

    isNoListOrTypedArray.link(&jit);
    Jump isString = jit.branch32(CCallHelpers::Equal, registers.type, TrustedImm32(StringType));
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    jit.zeroExtend32ToWord(key, index);
    jit.load8(Address(base, JSCell::indexingTypeAndMiscOffset()), shape);
    Jump noButterfly = jit.branchTest32(CCallHelpers::Zero, shape, TrustedImm32(IndexingShapeMask));
    Jump isNoListOfDoubles = jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(ArrayWithDouble));
    Label hasDoubleShape = jit.label();
    absent.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength())));
    returnDoubleUnlessHole(jit, registers, element, numberScratch, absent);

    isNoListOfDoubles.link(&jit);
    jit.and32(TrustedImm32(IndexingShapeMask), shape);
    jit.branch32(CCallHelpers::Equal, shape, TrustedImm32(ContiguousShape)).linkTo(hasContiguousShape, &jit);
    jit.branch32(CCallHelpers::Equal, shape, TrustedImm32(Int32Shape)).linkTo(hasContiguousShape, &jit);
    absent.append(jit.branch32(CCallHelpers::Equal, shape, TrustedImm32(UndecidedShape)));
    jit.branch32(CCallHelpers::Equal, shape, TrustedImm32(DoubleShape)).linkTo(hasDoubleShape, &jit);
    loadArrayStorageElementAndReturn(jit, registers, probe, absent, slow);

    absent.link(&jit);
    JumpList isNoArray;
    Label isAbsent = emitAbsentElement(jit, registers, slow, isNoArray);
    isOutsideView.linkTo(isAbsent, &jit);

    isString.link(&jit);
    loadStringCharacterAndReturn(jit, registers, slow, isAbsent);

    noButterfly.link(&jit);
    JumpList isNotCompiledObject = branchIfNotCompiledObject(jit, base);
    JumpList compiledObjectHasNone;
    loadCompiledObjectElementAndReturn(jit, registers, numberScratch, probe, slow, compiledObjectHasNone);

    isNotCompiledObject.link(&jit);
    JumpList isNoView;
    loadTypedArrayElementAndReturn(jit, registers, numberScratch, slow, isAbsent, isNoView, isInsideView);

    isNoView.link(&jit);
    isNeitherStringNorCompiledObject.link(&jit);
    Jump isNotMapped = jit.branch32(CCallHelpers::NotEqual, registers.type, TrustedImm32(DirectArgumentsType));
    Jump isOverridden = jit.branchTestPtr(CCallHelpers::NonZero, Address(base, DirectArguments::offsetOfMappedArguments()));
    jit.zeroExtend32ToWord(key, index);
    Jump isPastEnd = jit.branch32(CCallHelpers::AboveOrEqual, index, Address(base, DirectArguments::offsetOfLength()));
    jit.load64(BaseIndex(base, index, CCallHelpers::TimesEight, DirectArguments::storageOffset()), jit.result());
    jit.returnToCaller();

    isNotMapped.link(&jit);
    isOverridden.link(&jit);
    isPastEnd.link(&jit);
    answerWhereNoObjectOfChainHasElements(jit, registers, slow, isAbsent, compiledObjectHasNone, isNoArray);

    notInt32.link(&jit);
    Jump notNumber = jit.branchTest64(CCallHelpers::Zero, key, numberTag);
    unboxDouble(jit, key, storage, number);
    jit.branchConvertDoubleToInt32(number, storage, slow, numberScratch, false);
    boxInt32(jit, storage, key);
    jit.jump().linkTo(indexReady, &jit);

    notNumber.link(&jit);
    slow.append(jit.branchIfNotCell(base));
    Jump keyIsCell = jit.branchIfCell(key);
    replaceImmediateKeyWithString(jit, key, storage, slow);
    keyIsCell.link(&jit);
    checkStubOperands(getByValCachedCells(registersOfCaller), { base, key });
    jit.jumpToStub(getByValCachedCells(registersOfCaller));

    slow.link(&jit);
    {
        const GPRReg text = registers.type;
        const GPRReg noHeader = index;
        static_assert(areDistinctOnEveryISA(StubRegister::R0, StubRegister::A1, slotPayloadRegister, slotHeaderRegister, StubRegister::T11));
        checkStubOperands(throughProxy(TrapOfProxy::Get), { base, text, noHeader });
        JumpList operationReads;
        loadTextOfIndexForTrap(jit, base, key, storage, index, text, operationReads);
        jit.move(TrustedImm32(0), noHeader);
        jit.jumpToStub(throughProxy(TrapOfProxy::Get));
        operationReads.link(&jit);
    }
    if (registersOfCaller == RegistersOfCaller::AreLost) {
        callBinaryOperation(jit, Entry::operationAOTGetByVal);
        return;
    }
    jit.callOperationAndReturn(Entry::operationAOTGetByVal, { .saves = OperationCall::Saves::CallerSavedGPRsAndFewFPRs, .secondArgumentIn = base, .thirdArgumentIn = key });
}

void generateGetByVal(StubAssembler& jit)
{
    generateGetByVal(jit, RegistersOfCaller::AreLost);
}

void generateGetByValKeepingRegisters(StubAssembler& jit)
{
    generateGetByVal(jit, RegistersOfCaller::AreKept);
}

static ECMAMode ecmaModeOf(ElementStoreMode mode)
{
    switch (mode) {
    case ElementStoreMode::Strict:
        return ECMAMode::strict();
    case ElementStoreMode::Sloppy:
        return ECMAMode::sloppy();
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static Jump emitPutByValAtConstantIndexEntry(StubAssembler& jit, const ElementRegisters& registers, GPRReg value, ECMAMode mode)
{
    const auto [base, index, storage, length, type, number] = registers;
    JumpList notHandled;

    const BaseIndex element(storage, index, CCallHelpers::TimesEight);

    jit.bindEntry(putByValAtConstantIndex(mode));
    auto [isContiguous, isInt32] = branchOnPlainArray(jit, registers, notHandled);
    Jump storesInt32 = jit.branch64(CCallHelpers::AboveOrEqual, value, numberTag);
    notHandled.append(jit.branchTest64(CCallHelpers::Zero, value, numberTag));
    unboxDouble(jit, value, type, number);
    notHandled.append(jit.branchIfNaN(number));
    Label isReady = jit.label();
    jit.storeDouble(number, element);
    jit.returnToCaller();

    storesInt32.link(&jit);
    jit.convertInt32ToDouble(value, number);
    jit.jump().linkTo(isReady, &jit);

    isInt32.link(&jit);
    notHandled.append(jit.branch64(CCallHelpers::Below, value, numberTag));
    isContiguous.link(&jit);
    notHandled.append(jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength())));
    jit.store64(value, element);
    returnAfterStoring(jit, base, value);

    notHandled.link(&jit);
    boxInt32(jit, index, index);
    return jit.jump();
}

void generatePutByValAtKnownIndex(StubAssembler& jit)
{
    const unsigned index = jit.key().count();
    const ECMAMode mode = ecmaModeOf(static_cast<ElementStoreMode>(jit.key().form()));
    const GPRReg base = jit.clobberOperand(0);
    const GPRReg value = jit.operand(1);
    const GPRReg key = jit.allocateScratch(StubRegister::A1);
    const GPRReg storage = jit.allocateScratch(StubRegister::T11);
    JumpList notHandled;
    Address element = loadPlainArrayElementAddress(jit, base, storage, index, notHandled);
    jit.store64(value, element);
    returnAfterStoring(jit, base, value);

    notHandled.link(&jit);
    jit.move(TrustedImm32(static_cast<int32_t>(index)), key);
    checkStubOperands(putByValAtConstantIndex(mode), { base, key, value });
    jit.jumpToStub(putByValAtConstantIndex(mode));
}

static void emitPutByValAtIndexEntry(StubAssembler& jit, const ElementRegisters& registers, GPRReg value, ECMAMode mode)
{
    const auto [base, index, storage, length, type, number] = registers;
    JumpList notHandled;

    jit.bindEntry(putByVal(true, mode));
    notHandled.append(jit.branchIfNotCell(base));
    loadPristineArrayKind(jit, base, storage, IndexingShapeMask | CopyOnWrite | MayHaveIndexedAccessors);
    Jump isNotContiguous = jit.branch32(CCallHelpers::NotEqual, storage, TrustedImm32(ContiguousShape));
    Label storesValue = jit.label();
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    jit.load32(Address(storage, Butterfly::offsetOfPublicLength()), length);
    notHandled.append(jit.branch64(CCallHelpers::AboveOrEqual, index, length));
    jit.store64(value, BaseIndex(storage, index, CCallHelpers::TimesEight));
    returnAfterStoring(jit, base, value);

    isNotContiguous.link(&jit);
    Jump hasNoIndexedStorage = jit.branchTest32(CCallHelpers::Zero, storage, TrustedImm32(IndexingShapeMask));
    notHandled.append(jit.branch32(CCallHelpers::NotEqual, storage, TrustedImm32(Int32Shape)));
    jit.branch64(CCallHelpers::AboveOrEqual, value, numberTag).linkTo(storesValue, &jit);
    notHandled.append(jit.jump());

    hasNoIndexedStorage.link(&jit);
    static_assert(Int8ArrayType < Uint8ArrayType && Uint8ArrayType < Uint8ClampedArrayType && Uint8ClampedArrayType < Int16ArrayType && Int16ArrayType < Uint16ArrayType && Uint16ArrayType < Int32ArrayType && Int32ArrayType < Uint32ArrayType && Uint32ArrayType < Float64ArrayType);
    jit.load8(Address(base, JSCell::typeInfoTypeOffset()), type);
    jit.sub32(type, TrustedImm32(Int8ArrayType), storage);
    notHandled.append(jit.branch32(CCallHelpers::Above, storage, TrustedImm32(Float64ArrayType - Int8ArrayType)));
    notHandled.append(jit.branchTest8(CCallHelpers::NonZero, Address(base, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
    notHandled.append(jit.branchPtr(CCallHelpers::AboveOrEqual, index, Address(base, JSArrayBufferView::offsetOfLength())));
    jit.loadPtr(Address(base, JSArrayBufferView::offsetOfVector()), storage);
    Jump valueIsNoInt32 = jit.branch64(CCallHelpers::Below, value, numberTag);
    Jump hasNoBytes = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint8ArrayType));
    jit.store8(value, BaseIndex(storage, index, CCallHelpers::TimesOne));
    jit.returnToCaller();

    hasNoBytes.link(&jit);
    notHandled.append(jit.branch32(CCallHelpers::Equal, type, TrustedImm32(Uint8ClampedArrayType)));
    Jump hasNoHalfWords = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint16ArrayType));
    jit.store16(value, BaseIndex(storage, index, CCallHelpers::TimesTwo));
    jit.returnToCaller();

    hasNoHalfWords.link(&jit);
    Jump hasNoWords = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint32ArrayType));
    jit.store32(value, BaseIndex(storage, index, CCallHelpers::TimesFour));
    jit.returnToCaller();

    hasNoWords.link(&jit);
    notHandled.append(jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(Float64ArrayType)));
    jit.convertInt32ToDouble(value, number);
    Label storesDouble = jit.label();
    jit.storeDouble(number, BaseIndex(storage, index, CCallHelpers::TimesEight));
    jit.returnToCaller();

    valueIsNoInt32.link(&jit);
    notHandled.append(jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(Float64ArrayType)));
    notHandled.append(jit.branchTest64(CCallHelpers::Zero, value, numberTag));
    unboxDouble(jit, value, length, number);
    jit.jump().linkTo(storesDouble, &jit);

    notHandled.link(&jit);
    jit.boxInt52(index, index, storage, number);
}

static void storeTypedArrayElementAndReturn(StubAssembler& jit, const ElementRegisters& registers, GPRReg value, GPRReg doubleBits, JumpList& slow, JumpList& isNoTypedArray)
{
    const auto [base, key, storage, index, type, number] = registers;

    JumpList isOutside;
    checkTypedArrayAccess(jit, registers, slow, &isOutside, &isNoTypedArray);
    Jump valueIsNotInt32 = jit.branch64(CCallHelpers::Below, value, numberTag);
    auto forJSType = [&](JSType viewType, const auto& store) {
        Jump other = jit.branch32(CCallHelpers::NotEqual, type, TrustedImm32(viewType));
        store();
        jit.returnToCaller();
        other.link(&jit);
    };
    auto store32 = [&] { jit.store32(value, BaseIndex(storage, index, CCallHelpers::TimesFour)); };
    auto store16 = [&] { jit.store16(value, BaseIndex(storage, index, CCallHelpers::TimesTwo)); };
    auto store8 = [&] { jit.store8(value, BaseIndex(storage, index, CCallHelpers::TimesOne)); };
    auto storeDouble = [&] { jit.storeDouble(number, BaseIndex(storage, index, CCallHelpers::TimesEight)); };
    auto storeFloat = [&] {
        jit.convertDoubleToFloat(number, number);
        jit.storeFloat(number, BaseIndex(storage, index, CCallHelpers::TimesFour));
    };
    Jump hasNoBytes = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint8ArrayType));
    store8();
    jit.returnToCaller();

    hasNoBytes.link(&jit);
    Jump hasNoHalfWords = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint16ArrayType));
    Jump clampsInt32 = jit.branch32(CCallHelpers::Equal, type, TrustedImm32(Uint8ClampedArrayType));
    store16();
    jit.returnToCaller();

    hasNoHalfWords.link(&jit);
    Jump hasNoWords = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint32ArrayType));
    store32();
    jit.returnToCaller();

    hasNoWords.link(&jit);
    jit.convertInt32ToDouble(value, number);
    forJSType(Float64ArrayType, storeDouble);
    forJSType(Float32ArrayType, storeFloat);
    slow.append(jit.jump());

    clampsInt32.link(&jit);
    jit.zeroExtend32ToWord(value, doubleBits);
    Jump int32FitsByte = jit.branch32(CCallHelpers::BelowOrEqual, doubleBits, TrustedImm32(UINT8_MAX));
    jit.rshift32(TrustedImm32(31), doubleBits);
    jit.not32(doubleBits);
    int32FitsByte.link(&jit);
    jit.store8(doubleBits, BaseIndex(storage, index, CCallHelpers::TimesOne));
    jit.returnToCaller();

    valueIsNotInt32.link(&jit);
    Jump valueIsNoNumber = jit.branchTest64(CCallHelpers::Zero, value, numberTag);
    unboxDouble(jit, value, doubleBits, number);
    forJSType(Float64ArrayType, storeDouble);
    forJSType(Float32ArrayType, storeFloat);
    Jump isClamped = jit.branch32(CCallHelpers::Equal, type, TrustedImm32(Uint8ClampedArrayType));
    slow.append(jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint32ArrayType)));
#if CPU(ARM64)
    if (jit.supportsDoubleToInt32ConversionUsingJavaScriptSemantics())
        jit.convertDoubleToInt32UsingJavaScriptSemantics(number, doubleBits);
    else
#endif
        slow.append(jit.branchTruncateDoubleToInt32ViaInt64(number, doubleBits));
    Jump hasWords = jit.branch32(CCallHelpers::AboveOrEqual, type, TrustedImm32(Int32ArrayType));
    Jump hasHalfWords = jit.branch32(CCallHelpers::AboveOrEqual, type, TrustedImm32(Int16ArrayType));
    jit.store8(doubleBits, BaseIndex(storage, index, CCallHelpers::TimesOne));
    jit.returnToCaller();
    hasHalfWords.link(&jit);
    jit.store16(doubleBits, BaseIndex(storage, index, CCallHelpers::TimesTwo));
    jit.returnToCaller();
    hasWords.link(&jit);
    jit.store32(doubleBits, BaseIndex(storage, index, CCallHelpers::TimesFour));
    jit.returnToCaller();

    isClamped.link(&jit);
    jit.roundTowardNearestIntDouble(number, number);
    jit.truncateDoubleToInt64(number, doubleBits);
    Jump fitsByte = jit.branch64(CCallHelpers::BelowOrEqual, doubleBits, TrustedImm32(UINT8_MAX));
    slow.append(jit.branchSub64(CCallHelpers::Overflow, TrustedImm32(1), doubleBits));
    jit.rshift64(TrustedImm32(63), doubleBits);
    jit.not32(doubleBits);
    fitsByte.link(&jit);
    jit.store8(doubleBits, BaseIndex(storage, index, CCallHelpers::TimesOne));
    jit.returnToCaller();

    valueIsNoNumber.link(&jit);
    const GPRReg converted = doubleBits;
    slow.append(jit.branchIfCell(value));
    jit.compare64(CCallHelpers::Equal, value, TrustedImm32(JSValue::ValueTrue), converted);
    Jump holdsNoIntegers = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint32ArrayType));
    Jump holdsNoBytes = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint8ClampedArrayType));
    jit.store8(converted, BaseIndex(storage, index, CCallHelpers::TimesOne));
    jit.returnToCaller();

    holdsNoBytes.link(&jit);
    Jump holds32Bits = jit.branch32(CCallHelpers::Above, type, TrustedImm32(Uint16ArrayType));
    jit.store16(converted, BaseIndex(storage, index, CCallHelpers::TimesTwo));
    jit.returnToCaller();

    holds32Bits.link(&jit);
    jit.store32(converted, BaseIndex(storage, index, CCallHelpers::TimesFour));
    jit.returnToCaller();

    holdsNoIntegers.link(&jit);
    slow.append(jit.branch32(CCallHelpers::Below, type, TrustedImm32(Float32ArrayType)));
    slow.append(jit.branch32(CCallHelpers::Above, type, TrustedImm32(Float64ArrayType)));
    jit.convertInt32ToDouble(converted, number);
    Jump isDefined = jit.branch64(CCallHelpers::NotEqual, value, TrustedImm32(JSValue::ValueUndefined));
    jit.move(TrustedImm64(std::bit_cast<int64_t>(PNaN)), converted);
    jit.move64ToDouble(converted, number);
    isDefined.link(&jit);
    forJSType(Float64ArrayType, storeDouble);
    storeFloat();
    jit.returnToCaller();

    isOutside.link(&jit);
    Jump isNumber = jit.branchTest64(CCallHelpers::NonZero, value, numberTag);
    slow.append(jit.branchIfCell(value));
    isNumber.link(&jit);
    slow.append(jit.branch32(CCallHelpers::Equal, type, TrustedImm32(BigInt64ArrayType)));
    slow.append(jit.branch32(CCallHelpers::Equal, type, TrustedImm32(BigUint64ArrayType)));
    jit.returnToCaller();
}

template<typename Functor>
static void storeOrAppendAndReturn(StubAssembler& jit, const ElementRegisters& registers, GPRReg allocator, GPRReg scratch, JumpList& slow, const Functor& storeAndReturn)
{
    const auto [base, key, storage, index, newLength, number] = registers;

    Label loadStorage = jit.label();
    jit.loadPtr(Address(base, JSObject::butterflyOffset()), storage);
    jit.zeroExtend32ToWord(key, index);
    Jump isPastLength = jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfPublicLength()));
    Label stores = jit.label();
    storeAndReturn(BaseIndex(storage, index, CCallHelpers::TimesEight));

    isPastLength.link(&jit);
    Jump isBeyondVector = jit.branch32(CCallHelpers::AboveOrEqual, index, Address(storage, Butterfly::offsetOfVectorLength()));
    jit.add32(TrustedImm32(1), index, newLength);
    jit.store32(newLength, Address(storage, Butterfly::offsetOfPublicLength()));
    jit.jump().linkTo(stores, &jit);

    isBeyondVector.link(&jit);
    slow.append(jit.branch32(CCallHelpers::AboveOrEqual, index, TrustedImm32(std::numeric_limits<int32_t>::max())));
    JumpList cannotGrow;
    const GPRReg length = key;
    const GPRReg neededLength = index;
    jit.load32(Address(storage, Butterfly::offsetOfPublicLength()), length);
    jit.add32(TrustedImm32(1), neededLength);
    growVectorFor(jit, { .array = base, .butterfly = storage, .length = length, .storage = newLength, .allocator = allocator, .scratch = scratch, .mayBeOrdinaryObject = true, .maxNeededLength = maxLengthForElementwiseCopy + 1 }, neededLength, cannotGrow);
    auto writeKeyAgain = [&] {
        jit.sub32(TrustedImm32(1), index);
        boxInt32(jit, index, key);
    };
    writeKeyAgain();
    jit.jump().linkTo(loadStorage, &jit);

    cannotGrow.link(&jit);
    writeKeyAgain();
    slow.append(jit.jump());
}

static void storeDoubleElementAndReturn(StubAssembler& jit, const ElementRegisters& registers, GPRReg value, GPRReg allocator, GPRReg doubleBits, JumpList& slow)
{
    const FPRReg number = registers.number;

    Jump isInt32 = jit.branch64(CCallHelpers::AboveOrEqual, value, numberTag);
    slow.append(jit.branchTest64(CCallHelpers::Zero, value, numberTag));
    unboxDouble(jit, value, doubleBits, number);
    slow.append(jit.branchIfNaN(number));
    Label isReady = jit.label();
    storeOrAppendAndReturn(jit, registers, allocator, doubleBits, slow, [&](BaseIndex element) {
        jit.storeDouble(number, element);
        jit.returnToCaller();
    });

    isInt32.link(&jit);
    jit.convertInt32ToDouble(value, number);
    jit.jump().linkTo(isReady, &jit);
}

StubSignature signatureOfStoreElementOfCompiledObject(StubKey key) { return signatureOfPutByVal(key); }

void generateStoreElementOfCompiledObject(StubAssembler& jit)
{
    static_assert(areDistinctOnEveryISA(StubRegister::R0, StubRegister::A1, StubRegister::A2, StubRegister::T9, StubRegister::T11, StubRegister::T12, StubRegister::T13, StubRegister::A3, StubRegister::A4));
    static_assert(sizeof(PrototypeTransition) == 16 && hasOneBitSet(numberOfPrototypeTransitions) && MarkedSpace::sizeStep == 2 * sizeof(Allocator) && sizeof(IndexingHeader) == sizeof(EncodedJSValue));
    constexpr size_t sizeOfExtraProperties = JSObject::offsetOfInlineStorage() + extraPropertiesInlineCapacity * sizeof(EncodedJSValue);
    static_assert(!(sizeOfExtraProperties % MarkedSpace::sizeStep));
    const PutMode mode = static_cast<PutMode>(jit.key().form());
    const GPRReg base = jit.clobberOperand(0);
    const GPRReg key = jit.clobberOperand(1);
    const GPRReg value = jit.operand(2);
    const GPRReg extraProperties = jit.allocateScratch(StubRegister::T11);
    const GPRReg index = jit.allocateScratch(StubRegister::T12);
    const GPRReg butterfly = jit.allocateScratch(StubRegister::T13);
    const GPRReg structure = jit.allocateScratch(StubRegister::A3);
    const GPRReg scratch = jit.allocateScratch(StubRegister::A4);
    const GPRReg transition = jit.allocateScratch(StubRegister::T9);
    const GPRReg hiddenWordOffset = butterfly;
    const GPRReg shape = butterfly;
    const BaseIndex element(butterfly, index, CCallHelpers::TimesEight);
    const Address orderWord(base, offsetOfOrderWord);
    const Address publicLength(butterfly, Butterfly::offsetOfPublicLength());
    JumpList slow;
    auto findRememberedStructure = [&](GPRReg structureID) {
        jit.load32(Address(base, JSCell::structureIDOffset()), structureID);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.extraPropertiesWithElementsStructure)), scratch);
        jit.xor32(scratch, structureID, transition);
        jit.urshift32(TrustedImm32(prototypeTransitionHashShift), transition);
        jit.and32(TrustedImm32(numberOfPrototypeTransitions - 1), transition);
        jit.lshift32(TrustedImm32(4), transition);
        jit.addPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(objects.prototypeTransitions)), transition);
        slow.append(jit.branch64(CCallHelpers::NotEqual, Address(transition, OBJECT_OFFSETOF(PrototypeTransition, prototype)), scratch));
        slow.append(jit.branch32(CCallHelpers::NotEqual, Address(transition, OBJECT_OFFSETOF(PrototypeTransition, before)), structureID));
    };

    Jump hasNoExtraProperties = jit.branchTest32(CCallHelpers::Zero, orderWord, TrustedImm32(orderWordHasExtraProperties));
    loadStructure(jit, base, structure);
    loadExtraPropertiesByStructure(jit, base, structure, hiddenWordOffset, extraProperties, slow);
    jit.load8(Address(extraProperties, JSCell::indexingTypeAndMiscOffset()), shape);
    jit.and32(TrustedImm32(IndexingShapeMask | CopyOnWrite), shape);
    Jump isContiguous = jit.branch32(CCallHelpers::Equal, shape, TrustedImm32(ContiguousShape));
    slow.append(jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(Int32Shape)));
    slow.append(jit.branch64(CCallHelpers::Below, value, numberTag));
    isContiguous.link(&jit);
    jit.loadPtr(Address(extraProperties, JSObject::butterflyOffset()), butterfly);
    jit.zeroExtend32ToWord(key, index);
    Jump isBeyondLength = jit.branch32(CCallHelpers::AboveOrEqual, index, publicLength);
    Jump isHole = jit.branchTest64(CCallHelpers::Zero, element);
    Label storeValue = jit.label();
    jit.store64(value, element);
    jit.move(extraProperties, base);
    returnAfterStoring(jit, base, value);

    isHole.link(&jit);
    isBeyondLength.link(&jit);
    slow.append(jit.branchIfNotType(extraProperties, FinalObjectType));
    slow.append(jit.branchTest32(CCallHelpers::NonZero, Address(structure, Structure::bitFieldOffset()), TrustedImm32(Structure::s_mayBePrototypeBits)));
    JumpList hasOtherPrototype;
    hasOtherPrototype.append(jit.branchTest8(CCallHelpers::NonZero, Address(structure, CompiledStructure::offsetOfFlags()), TrustedImm32(static_cast<uint8_t>(CompiledStructure::Flag::HasOtherPrototype))));
    jit.load64(Address(structure, Structure::prototypeOffset()), structure);
    hasOtherPrototype.append(jit.branch64(CCallHelpers::NotEqual, structure, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.objectPrototype))));
    Label mayAddElement = jit.label();
    slow.append(jit.branchTest32(CCallHelpers::NonZero, orderWord, TrustedImm32(~(orderAndCountMask | orderWordHasExtraProperties))));
    jit.branch32(CCallHelpers::Below, index, publicLength).linkTo(storeValue, &jit);
    Jump isBeyondVector = jit.branch32(CCallHelpers::AboveOrEqual, index, Address(butterfly, Butterfly::offsetOfVectorLength()));
    Label lengthen = jit.label();
    jit.add32(TrustedImm32(1), index, structure);
    jit.store32(structure, publicLength);
    jit.jump().linkTo(storeValue, &jit);

    isBeyondVector.link(&jit);
    const GPRReg neededLength = index;
    JumpList cannotGrow;
    slow.append(jit.branch32(CCallHelpers::AboveOrEqual, index, TrustedImm32(maxLengthForElementwiseCopy)));
    jit.load32(publicLength, transition);
    jit.add32(TrustedImm32(1), neededLength);
    growVectorFor(jit, { .array = extraProperties, .butterfly = butterfly, .length = transition, .storage = structure, .allocator = scratch, .scratch = key, .isOfExtraProperties = true }, neededLength, cannotGrow);
    jit.sub32(TrustedImm32(1), index);
    jit.loadPtr(Address(extraProperties, JSObject::butterflyOffset()), butterfly);
    jit.jump().linkTo(lengthen, &jit);

    cannotGrow.link(&jit);
    jit.sub32(TrustedImm32(1), index);
    boxInt32(jit, index, key);
    slow.append(jit.jump());

    hasOtherPrototype.link(&jit);
    findRememberedStructure(structure);
    jit.jump().linkTo(mayAddElement, &jit);

    hasNoExtraProperties.link(&jit);
    const GPRReg structureID = structure;
    const GPRReg allocator = structure;
    const GPRReg vectorLength = scratch;
    const GPRReg sizeStep = extraProperties;
    slow.append(jit.branchTest32(CCallHelpers::NonZero, orderWord, TrustedImm32(~orderAndCountMask)));
    jit.zeroExtend32ToWord(key, index);
    slow.append(jit.branch32(CCallHelpers::Above, index, TrustedImm32(maxIndexOfFirstElementStoredContiguously)));
    findRememberedStructure(structureID);
    slow.append(branchIfBarrierIsNeeded(jit, base, scratch));
    slow.append(branchIfOwnerIsInFrame(jit, scratch));

    jit.add32(TrustedImm32(1), index, sizeStep);
    jit.urshift32(sizeStep, TrustedImm32(1), scratch);
    jit.add32(scratch, sizeStep);
    Jump isLongEnough = jit.branch32(CCallHelpers::AboveOrEqual, sizeStep, TrustedImm32(BASE_CONTIGUOUS_VECTOR_LEN));
    jit.move(TrustedImm32(BASE_CONTIGUOUS_VECTOR_LEN), sizeStep);
    isLongEnough.link(&jit);
    jit.add32(TrustedImm32(2), sizeStep);
    jit.urshift32(TrustedImm32(1), sizeStep);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(allocation.auxiliarySpace)), allocator);
    jit.loadPtr(BaseIndex(allocator, sizeStep, CCallHelpers::TimesEight, CompleteSubspace::offsetOfAllocatorForSizeStep()), allocator);
    slow.append(jit.branchTestPtr(CCallHelpers::Zero, allocator));
    allocateCell(jit, butterfly, allocator, scratch, slow);
    jit.load32(Address(allocator, LocalAllocator::offsetOfCellSize()), vectorLength);
    jit.sub32(TrustedImm32(sizeof(IndexingHeader)), vectorLength);
    jit.urshift32(TrustedImm32(3), vectorLength);
    jit.addPtr(TrustedImm32(sizeof(IndexingHeader)), butterfly);
    jit.store32(vectorLength, Address(butterfly, Butterfly::offsetOfVectorLength()));
    jit.add32(TrustedImm32(1), index, structure);
    jit.store32(structure, publicLength);
    Label clearPrevious = jit.label();
    jit.sub32(TrustedImm32(1), vectorLength);
    jit.store64(TrustedImm32(0), BaseIndex(butterfly, vectorLength, CCallHelpers::TimesEight));
    jit.branchTest32(CCallHelpers::NonZero, vectorLength).linkTo(clearPrevious, &jit);
    jit.store64(value, element);

    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(allocation.cellSpace)), allocator);
    jit.loadPtr(Address(allocator, CompleteSubspace::offsetOfAllocatorForSizeStep() + static_cast<int32_t>(sizeOfExtraProperties / MarkedSpace::sizeStep * sizeof(Allocator))), allocator);
    slow.append(jit.branchTestPtr(CCallHelpers::Zero, allocator));
    allocateCell(jit, extraProperties, allocator, scratch, slow);
    jit.load64(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.headerOfExtraPropertiesWithElements)), scratch);
    jit.store64(scratch, Address(extraProperties, JSCell::structureIDOffset()));
    jit.storePtr(butterfly, Address(extraProperties, JSObject::butterflyOffset()));
    for (unsigned word = 0; word < extraPropertiesInlineCapacity; ++word)
        jit.store64(TrustedImm32(0), Address(extraProperties, JSObject::offsetOfInlineStorage() + static_cast<int32_t>(word * sizeof(EncodedJSValue))));
    fenceAfterAllocation(jit);

    jit.load32(Address(transition, OBJECT_OFFSETOF(PrototypeTransition, after)), structureID);
    jit.move(structureID, scratch);
    decodeStructureID(jit, scratch);
    jit.load32(Address(scratch, CompiledStructure::offsetOfExtraPropertiesSlot()), scratch);
    jit.and32(TrustedImm32(SlotData::maxOffset), scratch);
    if (jit.options().useWideReferences)
        jit.store64(extraProperties, BaseIndex(base, scratch, CCallHelpers::TimesOne));
    else {
        encodeCell32(jit, extraProperties, index);
        jit.store32(index, BaseIndex(base, scratch, CCallHelpers::TimesOne));
    }
    jit.or32(TrustedImm32(orderWordHasExtraProperties), orderWord);
    jit.store32(structureID, Address(base, JSCell::structureIDOffset()));
    jit.returnToCaller();

    slow.link(&jit);
    if (mode == PutMode::Define) {
        jit.callOperationAndReturn(Entry::operationAOTDefineField, { .returns = OperationCall::Returns::Void, .secondArgumentIn = base, .thirdArgumentIn = key, .fourthArgumentIn = value });
        return;
    }
    jit.move(value, structure);
    jit.move(TrustedImm32(mode == PutMode::Strict ? 1 : 0), scratch);
    jit.callOperationAndReturn(Entry::operationAOTPutByVal, { .returns = OperationCall::Returns::Void, .secondArgumentIn = base, .thirdArgumentIn = key });
}

void generatePutByVal(StubAssembler& jit)
{
    const ElementRegisters registers = allocateElementRegisters(jit);
    const GPRReg value = jit.operand(2);
    const GPRReg valueArgument = jit.allocateScratch(StubRegister::A3);
    const GPRReg doubleBits = jit.allocateScratch(StubRegister::A4);
    const GPRReg isStrictArgument = doubleBits;
    const ECMAMode mode = ecmaModeOf(static_cast<ElementStoreMode>(jit.key().form()));
    const GPRReg base = registers.base;
    const GPRReg key = registers.key;
    const GPRReg shape = registers.storage;
    JumpList slow;

    Jump isConstantIndex = emitPutByValAtConstantIndexEntry(jit, registers, value, mode);
    emitPutByValAtIndexEntry(jit, registers, value, mode);
    jit.bindEntry(jit.key());
    slow.append(jit.branch64(CCallHelpers::Below, key, numberTag));
    isConstantIndex.link(&jit);
    slow.append(jit.branchIfNotCell(base));
    jit.load8(Address(base, JSCell::indexingTypeAndMiscOffset()), shape);
    jit.and32(TrustedImm32(IndexingShapeMask | CopyOnWrite), shape);
    Jump isNotContiguous = jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(ContiguousShape));
    Label storesValue = jit.label();
    storeOrAppendAndReturn(jit, registers, valueArgument, doubleBits, slow, [&](BaseIndex element) {
        jit.store64(value, element);
        returnAfterStoring(jit, base, value);
    });

    isNotContiguous.link(&jit);
    Jump hasIndexedStorage = jit.branchTest32(CCallHelpers::NonZero, shape);
    JumpList isNoTypedArray;
    storeTypedArrayElementAndReturn(jit, registers, value, doubleBits, slow, isNoTypedArray);

    isNoTypedArray.link(&jit);
    const StubKey storeInCompiledObject = storeElementOfCompiledObject(mode.isStrict() ? PutMode::Strict : PutMode::Sloppy);
    checkStubOperands(storeInCompiledObject, { base, key, value });
    jit.linkToStub(jit.branch32(CCallHelpers::Equal, registers.type, TrustedImm32(CompiledObjectType)), storeInCompiledObject);
    slow.append(jit.jump());

    hasIndexedStorage.link(&jit);
    Jump isNotInt32Shape = jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(Int32Shape));
    slow.append(jit.branch64(CCallHelpers::Below, value, numberTag));
    jit.jump().linkTo(storesValue, &jit);

    isNotInt32Shape.link(&jit);
    slow.append(jit.branch32(CCallHelpers::NotEqual, shape, TrustedImm32(DoubleShape)));
    storeDoubleElementAndReturn(jit, registers, value, valueArgument, doubleBits, slow);

    slow.link(&jit);
    {
        const GPRReg text = registers.type;
        const GPRReg storedValue = jit.reuseScratch(valueStoredThroughProxyRegister);
        const GPRReg isStrict = jit.reuseScratch(StubRegister::T14);
        static_assert(areDistinctOnEveryISA(StubRegister::R0, StubRegister::A1, StubRegister::A2, slotPayloadRegister, valueStoredThroughProxyRegister, StubRegister::T14, StubRegister::T11, StubRegister::T12));
        checkStubOperands(throughProxy(TrapOfProxy::Set), { base, text, storedValue, isStrict });
        JumpList operationStores;
        loadTextOfIndexForTrap(jit, base, key, registers.storage, registers.index, text, operationStores);
        jit.move(value, storedValue);
        jit.move(TrustedImm32(mode.isStrict() ? 1 : 0), isStrict);
        jit.jumpToStub(throughProxy(TrapOfProxy::Set));
        operationStores.link(&jit);
    }
    JumpList keyIsNoImmediate;
    const StubKey storeUnderName = putByValCached(mode.isStrict() ? PutMode::Strict : PutMode::Sloppy);
    keyIsNoImmediate.append(jit.branchIfNotCell(base));
    replaceImmediateKeyWithString(jit, key, shape, keyIsNoImmediate);
    checkStubOperands(storeUnderName, { base, key, value });
    jit.jumpToStub(storeUnderName);
    keyIsNoImmediate.link(&jit);
    jit.move(value, valueArgument);
    jit.move(TrustedImm32(mode.isStrict() ? 1 : 0), isStrictArgument);
    jit.callOperationAndReturn(Entry::operationAOTPutByVal, {
        .returns = OperationCall::Returns::Void,
        .secondArgumentIn = base,
        .thirdArgumentIn = key,
    });
}

static JSType typeOfExpectedView(ExpectedElements expected)
{
    switch (expected) {
    case ExpectedElements::Int32Array:
        return Int32ArrayType;
    case ExpectedElements::Uint8Array:
        return Uint8ArrayType;
    case ExpectedElements::Float64Array:
        return Float64ArrayType;
    case ExpectedElements::Uint16Array:
        return Uint16ArrayType;
    case ExpectedElements::Float32Array:
        return Float32ArrayType;
    case ExpectedElements::Characters:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static void accessExpectedElementAndReturn(StubAssembler& jit, const ElementRegisters& registers, ExpectedElements expected, GPRReg index, std::optional<GPRReg> value, FPRReg numberScratch, JumpList& miss)
{
    const GPRReg base = registers.base;
    const GPRReg storage = registers.storage;
    const FPRReg number = registers.number;

    miss.append(jit.branchIfNotCell(base));
    miss.append(jit.branch8(CCallHelpers::NotEqual, Address(base, JSCell::typeInfoTypeOffset()), TrustedImm32(typeOfExpectedView(expected))));
    miss.append(jit.branchTest8(CCallHelpers::NonZero, Address(base, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
    miss.append(jit.branchPtr(CCallHelpers::AboveOrEqual, index, Address(base, JSArrayBufferView::offsetOfLength())));
    jit.loadPtr(Address(base, JSArrayBufferView::offsetOfVector()), storage);
    if (!value) {
        switch (expected) {
        case ExpectedElements::Int32Array:
            jit.load32(BaseIndex(storage, index, CCallHelpers::TimesFour), jit.result());
            break;
        case ExpectedElements::Uint8Array:
            jit.load8(BaseIndex(storage, index, CCallHelpers::TimesOne), jit.result());
            break;
        case ExpectedElements::Float64Array:
            jit.loadDouble(BaseIndex(storage, index, CCallHelpers::TimesEight), number);
            returnBoxedDouble(jit, registers, PureDouble::purify(jit, number, number), numberScratch);
            return;
        case ExpectedElements::Uint16Array:
            jit.load16(BaseIndex(storage, index, CCallHelpers::TimesTwo), jit.result());
            break;
        case ExpectedElements::Float32Array:
            jit.loadFloat(BaseIndex(storage, index, CCallHelpers::TimesFour), number);
            jit.convertFloatToDouble(number, number);
            returnBoxedDouble(jit, registers, PureDouble::purify(jit, number, number), numberScratch);
            return;
        case ExpectedElements::Characters:
            RELEASE_ASSERT_NOT_REACHED();
        }
#if CPU(X86_64)
        jit.or64(numberTag, jit.result());
#else
        boxInt32(jit, jit.result(), jit.result());
#endif
        jit.returnToCaller();
        return;
    }
    if (expected == ExpectedElements::Float64Array || expected == ExpectedElements::Float32Array) {
        auto storeNumber = [&] {
            if (expected == ExpectedElements::Float64Array) {
                jit.storeDouble(number, BaseIndex(storage, index, CCallHelpers::TimesEight));
                return;
            }
            jit.convertDoubleToFloat(number, number);
            jit.storeFloat(number, BaseIndex(storage, index, CCallHelpers::TimesFour));
        };
        Jump isInt32 = jit.branch64(CCallHelpers::AboveOrEqual, *value, numberTag);
        miss.append(jit.branchTest64(CCallHelpers::Zero, *value, numberTag));
        unboxDouble(jit, *value, registers.type, number);
        storeNumber();
        jit.returnToCaller();
        isInt32.link(&jit);
        jit.convertInt32ToDouble(*value, number);
        storeNumber();
        jit.returnToCaller();
        return;
    }
    miss.append(jit.branch64(CCallHelpers::Below, *value, numberTag));
    switch (expected) {
    case ExpectedElements::Int32Array:
        jit.store32(*value, BaseIndex(storage, index, CCallHelpers::TimesFour));
        break;
    case ExpectedElements::Uint8Array:
        jit.store8(*value, BaseIndex(storage, index, CCallHelpers::TimesOne));
        break;
    case ExpectedElements::Uint16Array:
        jit.store16(*value, BaseIndex(storage, index, CCallHelpers::TimesTwo));
        break;
    case ExpectedElements::Float64Array:
    case ExpectedElements::Float32Array:
    case ExpectedElements::Characters:
        RELEASE_ASSERT_NOT_REACHED();
    }
    jit.returnToCaller();
}

static void readCharacterAndReturn(StubAssembler& jit, const ElementRegisters& registers, GPRReg index, JumpList& miss)
{
    const GPRReg impl = registers.type;
    const GPRReg length = registers.storage;
    RELEASE_ASSERT(noOverlap(registers.base, index, impl, length));
    miss.append(jit.branchIfNotCell(registers.base));
    miss.append(jit.branchIfNotType(registers.base, StringType));
    jit.loadPtr(Address(registers.base, JSString::offsetOfValue()), impl);
    miss.append(jit.branchIfRopeStringImpl(impl));
    miss.append(jit.branchTest32(CCallHelpers::Zero, Address(impl, StringImpl::hashAndFlagsOffset()), TrustedImm32(StringImpl::flagIs8Bit())));
    jit.load32(Address(impl, StringImpl::lengthMemoryOffset()), length);
    miss.append(jit.branch64(CCallHelpers::AboveOrEqual, index, length));
    jit.loadPtr(Address(impl, StringImpl::dataOffset()), impl);
    jit.load8(BaseIndex(impl, index, CCallHelpers::TimesOne), impl);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(singleCharacterStrings)), jit.result());
    jit.loadPtr(BaseIndex(jit.result(), impl, CCallHelpers::TimesEight), jit.result());
    jit.returnToCaller();
}

static void emitEntriesExpecting(StubAssembler& jit, ExpectedElements expected, std::optional<GPRReg> value, StubKey atIndex, StubKey takesEverythingAtIndex, StubKey takesEverything)
{
    const ElementRegisters registers = allocateElementRegisters(jit);
    const FPRReg numberScratch = jit.allocateScratch(FPRInfo::fpRegT1);
    auto goOnToStub = [&](JumpList& miss, StubKey stub) {
        if (value)
            checkStubOperands(stub, { registers.base, registers.key, *value });
        else
            checkStubOperands(stub, { registers.base, registers.key });
        miss.link(&jit);
        jit.jumpToStub(stub);
    };

    auto accessAndReturn = [&](GPRReg index, JumpList& miss) {
        if (expected == ExpectedElements::Characters)
            readCharacterAndReturn(jit, registers, index, miss);
        else
            accessExpectedElementAndReturn(jit, registers, expected, index, value, numberScratch, miss);
    };
    JumpList missAtIndex;
    jit.bindEntry(atIndex);
    accessAndReturn(registers.key, missAtIndex);
    goOnToStub(missAtIndex, takesEverythingAtIndex);

    JumpList miss;
    jit.bindEntry(jit.key());
    miss.append(jit.branch64(CCallHelpers::Below, registers.key, numberTag));
    jit.signExtend32ToPtr(registers.key, registers.index);
    accessAndReturn(registers.index, miss);
    goOnToStub(miss, takesEverything);
}

void generateGetByValExpecting(StubAssembler& jit)
{
    const ExpectedElements expected = static_cast<ExpectedElements>(jit.key().form());
    emitEntriesExpecting(jit, expected, std::nullopt, getByValExpecting(true, expected), getByVal(true), getByVal(false));
}

void generatePutByValExpecting(StubAssembler& jit)
{
    const ECMAMode mode = jit.key().form() < numberOfExpectedElements ? ECMAMode::strict() : ECMAMode::sloppy();
    const ExpectedElements expected = static_cast<ExpectedElements>(jit.key().form() % numberOfExpectedElements);
    emitEntriesExpecting(jit, expected, jit.operand(2), putByValExpecting(true, mode, expected), putByVal(true, mode), putByVal(false, mode));
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
