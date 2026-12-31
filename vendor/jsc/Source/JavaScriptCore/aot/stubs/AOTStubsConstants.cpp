/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStubsConstants.h"

#if ENABLE(AOT)

#include "AOTImageText.h"
#include "AOTInstance.h"
#include "AOTRuntimeTable.h"
#include "AOTRuntimeWords.h"
#include "AOTSavedCodeAddresses.h"
#include "AOTStubHelpers.h"
#include "AOTStubRegisters.h"
#include "AOTStubsGlobalBindings.h"
#include "JSGlobalObject.h"
#include "JSString.h"
#include "RememberedSlot.h"
#include <wtf/CheckedArithmetic.h>

namespace JSC { namespace AOT {

static StubSignature signatureOfConstant()
{
    StubSignature signature = StubSignature::withGPRResult({ });
    signature.immediate = isARM64() ? gprOf(stubImmediateRegister) : GPRInfo::returnValueGPR;
    return signature;
}

static void createConstantAndReturn(StubAssembler& jit, Entry operation, GPRReg number)
{
    jit.callOperationAndReturn(operation, { .saves = OperationCall::Saves::CallerSavedRegisters, .checksException = false, .secondArgumentIn = number });
}

struct ConstantRegisters {
    GPRReg number;
    GPRReg result;
    GPRReg table;
    GPRReg index;
};

static ConstantRegisters allocateConstantRegisters(StubAssembler& jit)
{
    const GPRReg number = jit.immediate();
    const GPRReg result = jit.result();
#if CPU(X86_64)
    constexpr GPRReg table = CCallHelpers::s_scratchRegister;
    const GPRReg index = jit.allocateScratch(StubRegister::T9);
#else
    const GPRReg table = jit.allocateScratch(StubRegister::T11);
    const GPRReg index = jit.allocateScratch(StubRegister::T12);
#endif
    RELEASE_ASSERT(noOverlap(result, table, index, instanceGPR, cellCageBaseGPR) && number != table);
    return { number, result, table, index };
}

enum class CellReference : bool { Wide, Narrow };

static void returnCellFromTable(StubAssembler& jit, int32_t offsetOfTable, CellReference reference, Entry createOperation)
{
    const auto [number, result, table, index] = allocateConstantRegisters(jit);
    Jump isNotCreated;

    jit.loadPtr(Address(instanceGPR, offsetOfTable), table);
    jit.zeroExtend32ToWord(number, index);
    if (reference == CellReference::Narrow) {
        jit.load32(BaseIndex(table, index, CCallHelpers::TimesFour), result);
        isNotCreated = jit.branchTest32(CCallHelpers::Zero, result);
        decodeCell32(jit, result, result);
    } else {
        jit.load64(BaseIndex(table, index, CCallHelpers::TimesEight), result);
        isNotCreated = jit.branchTest64(CCallHelpers::Zero, result);
    }
    jit.returnToCaller();

    isNotCreated.link(&jit);
    createConstantAndReturn(jit, createOperation, index);
}

StubSignature signatureOfCreateConstant(StubKey key)
{
    StubSignature signature = signatureOfConstant();
    if (std::optional<GPRReg> numberAndResult = key.operandRegister()) {
        signature.firstResult = *numberAndResult;
        signature.immediate = *numberAndResult;
    }
    return signature;
}

#if CPU(X86_64)
static constexpr StubRegister newCellRegister = StubRegister::T10;
static constexpr StubRegister allocatorRegister = StubRegister::T11;
static constexpr StubRegister allocationScratchRegister = StubRegister::T12;
#else
static constexpr StubRegister newCellRegister = StubRegister::T13;
static constexpr StubRegister allocatorRegister = StubRegister::T14;
static constexpr StubRegister allocationScratchRegister = StubRegister::T15;
#endif

static void lockUnlessLocked(StubAssembler& jit, Address lock, GPRReg scratch, JumpList& isLocked)
{
#if CPU(X86_64)
    jit.move(TrustedImm32(1), scratch);
    jit.atomicXchg32(scratch, lock);
    isLocked.append(jit.branchTest32(CCallHelpers::NonZero, scratch));
#else
    const OwnedScratchRegister ownedScratch(jit);
    const GPRReg one = ownedScratch;
    RELEASE_ASSERT(noOverlap(lock.base, scratch, one));
    Label again = jit.label();
    jit.loadLinkAcq32(lock, scratch);
    isLocked.append(jit.branchTest32(CCallHelpers::NonZero, scratch));
    jit.move(TrustedImm32(1), one);
    jit.storeCond32(one, lock, scratch);
    jit.branchTest32(CCallHelpers::NonZero, scratch).linkTo(again, &jit);
#endif
}

static void storeRelease32(StubAssembler& jit, GPRReg value, BaseIndex address)
{
#if CPU(X86_64)
    jit.store32(value, address);
#else
    RELEASE_ASSERT(noOverlap(value, address.base));
    jit.getEffectiveAddress(address, address.base);
    jit.storeRel32(value, Address(address.base));
#endif
}

static void unlock(StubAssembler& jit, Address lock)
{
#if CPU(X86_64)
    jit.store32(TrustedImm32(0), lock);
#else
    jit.storeRel32(ARM64Registers::zr, lock);
#endif
}

struct LazyHeaderRegisters {
    GPRReg number;
    GPRReg record;
    GPRReg offset;
    GPRReg lazyHeaders;
    GPRReg word;
};

// For a string that has a record and is no identifier: the uid of an identifier is in its slot, which only C++ fills.
static void createLazyHeader(StubAssembler& jit, const LazyHeaderRegisters& r, unsigned longestTextWithoutHeader, JumpList& cannot)
{
    const GPRReg headerNumber = r.number;
    const GPRReg record = r.record;
    const GPRReg offset = r.offset;
    const GPRReg lazyHeaders = r.lazyHeaders;
    const GPRReg newHeader = lazyHeaders;
    const GPRReg word = r.word;
    constexpr unsigned flagsFor16Bit = StringImpl::hashAndFlagsOfStaticString(0, false);
    static_assert(StringImpl::hashAndFlagsOfStaticString(0, true) == (flagsFor16Bit | StringImpl::flagIs8Bit()));
    static_assert(sizeof(ImageStringRecord) == sizeof(uint64_t) && !OBJECT_OFFSETOF(ImageStringRecord, rangeOrIndex) && OBJECT_OFFSETOF(ImageStringRecord, hashAndFlags) == sizeof(uint32_t));
    static_assert(OBJECT_OFFSETOF(ImageStringHeader, unused) == OBJECT_OFFSETOF(ImageStringHeader, length) + sizeof(uint32_t));
    RELEASE_ASSERT(noOverlap(headerNumber, record, offset, lazyHeaders, word, instanceGPR));

    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.stringRecords)), record);
    jit.load64(BaseIndex(record, headerNumber, CCallHelpers::TimesEight), record);
    jit.move(record, word);
    jit.and32(TrustedImm32(ImageString::lengthMask), word);
    cannot.append(jit.branch32(CCallHelpers::BelowOrEqual, word, TrustedImm32(longestTextWithoutHeader)));
    lockUnlessLocked(jit, Address(lazyHeaders, OBJECT_OFFSETOF(LazyStringHeaderArena, isLocked)), word, cannot);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.lazyStringHeaderOffsets)), word);
    jit.load32(BaseIndex(word, headerNumber, CCallHelpers::TimesFour), word);
    Jump wasCreatedConcurrently = jit.branchTest32(CCallHelpers::NonZero, word);
    jit.load32(Address(lazyHeaders, OBJECT_OFFSETOF(LazyStringHeaderArena, end)), word);
    jit.add32(TrustedImm32(sizeof(LazyStringHeader)), Address(lazyHeaders, OBJECT_OFFSETOF(LazyStringHeaderArena, end)));
    jit.add64(word, newHeader);
    jit.move(record, word);
    jit.and32(TrustedImm32(ImageString::lengthMask), word);
    jit.store64(word, Address(newHeader, OBJECT_OFFSETOF(ImageStringHeader, length)));
    jit.zeroExtend32ToWord(record, word);
    jit.urshift32(TrustedImm32(ImageString::lengthBits), word);
    jit.add64(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.text)), word);
    jit.store64(word, Address(newHeader, OBJECT_OFFSETOF(ImageStringHeader, characters)));
    jit.urshift64(TrustedImm32(32), record);
    jit.move(record, word);
    jit.lshift32(TrustedImm32(StringImpl::s_flagCount), word);
    jit.or32(TrustedImm32(flagsFor16Bit), word);
    Jump is16Bit = jit.branchTest32(CCallHelpers::NonZero, record, TrustedImm32(ImageString::is16BitFlag));
    jit.or32(TrustedImm32(StringImpl::flagIs8Bit()), word);
    is16Bit.link(&jit);
    jit.store32(word, Address(newHeader, OBJECT_OFFSETOF(ImageStringHeader, hashAndFlags)));
    jit.store32(TrustedImm32(StringImpl::refCountOfStaticString()), Address(newHeader, OBJECT_OFFSETOF(ImageStringHeader, refCount)));
    jit.move(newHeader, offset);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(lazyStrings.headers)), lazyHeaders);
    jit.sub64(lazyHeaders, offset);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.lazyStringHeaderOffsets)), word);
    storeRelease32(jit, offset, BaseIndex(word, headerNumber, CCallHelpers::TimesFour));
    Jump isWritten = jit.jump();
    wasCreatedConcurrently.link(&jit);
    jit.move(word, offset);
    isWritten.link(&jit);
    unlock(jit, Address(lazyHeaders, OBJECT_OFFSETOF(LazyStringHeaderArena, isLocked)));
}

// StringImpl::ref(), for the string that a new cell is about to hold: the cell drops one reference when it dies.
// As there, the count of a static string is not written. The headers that an image makes are static, and so is the atom of a name of the engine.
static void refHeader(StubAssembler& jit, GPRReg header, GPRReg address, GPRReg count, GPRReg status)
{
    constexpr int32_t oneReference = 2;
    constexpr int32_t staticFlag = StringImpl::refCountOfStaticString();
    static_assert(StringImpl::State(oneReference, 0).hasOneRef());
    static_assert(hasOneBitSet(staticFlag) && StringImpl::State(staticFlag, 0).isStatic());
    Jump isStatic = jit.branchTest32(CCallHelpers::NonZero, Address(header, StringImpl::refCountOffset()), TrustedImm32(staticFlag));
#if CPU(X86_64)
    UNUSED_PARAM(address);
    UNUSED_PARAM(count);
    UNUSED_PARAM(status);
    jit.atomicAdd32(TrustedImm32(oneReference), Address(header, StringImpl::refCountOffset()));
#else
    RELEASE_ASSERT(noOverlap(header, address, count, status));
    jit.addPtr(TrustedImm32(StringImpl::refCountOffset()), header, address);
    Label again = jit.label();
    jit.loadLink32(Address(address), count);
    jit.add32(TrustedImm32(oneReference), count);
    jit.storeCond32(count, Address(address), status);
    jit.branchTest32(CCallHelpers::NonZero, status).linkTo(again, &jit);
#endif
    isStatic.link(&jit);
}

template<typename Functor>
static void createCellOfHeaderAndReturn(StubAssembler& jit, GPRReg headerAndResult, GPRReg scratch, GPRReg number, JumpList& cannot, const Functor& prepareHeader)
{
    const GPRReg wordAndResult = headerAndResult;
    const GPRReg header = headerAndResult;
    const GPRReg cell = gprOf(newCellRegister);
    const GPRReg allocator = gprOf(allocatorRegister);
    const GPRReg allocationScratch = gprOf(allocationScratchRegister);
    constexpr unsigned bitOfFlag = JSCell::typeInfoFlagsOffset() * 8 + getLSBSet(ConstantCellWords::flagOfStringConstant);
    RELEASE_ASSERT(noOverlap(headerAndResult, scratch, number, cell, allocator, allocationScratch, instanceGPR, cellCageBaseGPR));

    jit.preserving({ cell, allocator, allocationScratch }, [&] {
        JumpList cannotAllocate;
        prepareHeader(cannotAllocate);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.stringAllocator)), allocator);
        allocateCell(jit, cell, allocator, allocationScratch, cannotAllocate);
        // Nothing fails from here on: the reference is taken when it is certain that a cell gets the string.
        refHeader(jit, header, allocator, allocationScratch, scratch);
        jit.load64(Address(instanceGPR, AOT_INSTANCE_PREFIX_OFFSET(stringHeader)), scratch);
        constexpr unsigned shiftOfAtomFlagToCellBit = (JSCell::typeInfoFlagsOffset() * 8 + getLSBSet(static_cast<unsigned>(TypeInfoPerCellBit))) - getLSBSet(StringImpl::flagIsAtom());
        static_assert(hasOneBitSet(StringImpl::flagIsAtom()) && hasOneBitSet(static_cast<unsigned>(TypeInfoPerCellBit)));
        jit.load32(Address(header, StringImpl::hashAndFlagsOffset()), allocationScratch);
        static_assert(shiftOfAtomFlagToCellBit <= bitOfFlag);
        jit.and32(TrustedImm32(StringImpl::flagIsAtom()), allocationScratch);
        jit.or32(TrustedImm32(1 << (bitOfFlag - shiftOfAtomFlagToCellBit)), allocationScratch);
        jit.lshift64(TrustedImm32(shiftOfAtomFlagToCellBit), allocationScratch);
        jit.or64(allocationScratch, scratch);
        static_assert(JSString::offsetOfValue() == sizeof(uint64_t) && sizeof(JSString) == 2 * sizeof(uint64_t));
        jit.storePair64(scratch, header, cell, TrustedImm32(0));
        fenceAfterAllocation(jit);
        static_assert(InstanceLayout::sizeOfStringCell == sizeof(uint32_t));
        encodeCell32(jit, cell, scratch);
        jit.store32(scratch, BaseIndex(instanceGPR, number, CCallHelpers::TimesFour, InstanceLayout::offsetOfStringCells));
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.cardsOfStringCells)), scratch);
        jit.move(number, allocator);
        jit.urshift32(TrustedImm32(InstanceLayout::stringCellCardShift - 2), allocator);
        jit.store8(TrustedImm32(RememberedSlotSet::writtenCard), BaseIndex(scratch, allocator, CCallHelpers::TimesOne));
        jit.move(cell, wordAndResult);
        Jump isMade = jit.jump();
        cannotAllocate.link(&jit);
        jit.move(TrustedImm32(0), wordAndResult);
        isMade.link(&jit);
    });
    cannot.append(jit.branchTest64(CCallHelpers::Zero, wordAndResult));
    jit.returnToCaller();
}

static void createCellOfImageStringAndReturn(StubAssembler& jit, GPRReg wordAndResult, GPRReg scratch, GPRReg number, JumpList& cannot)
{
    const GPRReg header = wordAndResult;
    const GPRReg cell = gprOf(newCellRegister);
    const GPRReg allocator = gprOf(allocatorRegister);
    const GPRReg allocationScratch = gprOf(allocationScratchRegister);
    static_assert(sizeof(IdentifierSlot) == 1u << CCallHelpers::TimesEight);

    Jump isPlaced = jit.branch64(CCallHelpers::Above, Address(instanceGPR, AOT_INSTANCE_OFFSET(image.numberOfPlacedConstants)), number);
    cannot.append(jit.branchTest32(CCallHelpers::Zero, wordAndResult, TrustedImm32(ImageString::hasTextFlag)));
    jit.move(wordAndResult, scratch);
    jit.and32(TrustedImm32(ImageString::isAtomFlag | ImageString::hasIdentifierNumberFlag), scratch);
    cannot.append(jit.branch32(CCallHelpers::Equal, scratch, TrustedImm32(ImageString::isAtomFlag)));
    Jump isIdentifier = jit.branchTest32(CCallHelpers::NonZero, wordAndResult, TrustedImm32(ImageString::hasIdentifierNumberFlag));
    Jump hasNoHeader = jit.branchTest32(CCallHelpers::NonZero, wordAndResult, TrustedImm32(ImageString::hasNoHeaderFlag));
    createCellOfHeaderAndReturn(jit, wordAndResult, scratch, number, cannot, [&](JumpList& cannotAllocate) {
        const GPRReg headerNumber = wordAndResult;
        const GPRReg offset = allocator;
        const GPRReg lazyHeaders = allocationScratch;
        const GPRReg word = scratch;
        jit.and32(TrustedImm32(ImageString::hashMask), headerNumber);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.lazyStringHeaderOffsets)), word);
        jit.load32(BaseIndex(word, headerNumber, CCallHelpers::TimesFour), offset);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(lazyStrings.headers)), lazyHeaders);
        Jump isCreated = jit.branchTest32(CCallHelpers::NonZero, offset);

        createLazyHeader(jit, { headerNumber, cell, offset, lazyHeaders, word }, 1, cannotAllocate);

        isCreated.link(&jit);
        jit.getEffectiveAddress(BaseIndex(lazyHeaders, offset, CCallHelpers::TimesOne), header);
        cannotAllocate.append(jit.branch32(CCallHelpers::BelowOrEqual, Address(header, StringImpl::lengthMemoryOffset()), TrustedImm32(1)));
    });

    // A constant whose text is a name gets the atom of the name's slot and nothing else: compiled code compares the two by address.
    // An empty slot is left to C++, which fills it, and so is a text of at most one character, whose cell the VM shares.
    isIdentifier.link(&jit);
    createCellOfHeaderAndReturn(jit, wordAndResult, scratch, number, cannot, [&](JumpList& cannotAllocate) {
        const GPRReg identifierNumber = wordAndResult;
        const GPRReg slots = scratch;
        jit.and32(TrustedImm32(ImageString::hashMask), identifierNumber);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.identifierSlots)), slots);
        jit.loadPtr(BaseIndex(slots, identifierNumber, CCallHelpers::TimesEight), header);
        cannotAllocate.append(jit.branchTestPtr(CCallHelpers::Zero, header));
        cannotAllocate.append(jit.branch32(CCallHelpers::BelowOrEqual, Address(header, StringImpl::lengthMemoryOffset()), TrustedImm32(1)));
    });

    const GPRReg characters = scratch;
    const GPRReg newHeader = cell;
    const GPRReg hashAndFlags = allocator;
    const GPRReg length = allocationScratch;
    constexpr unsigned flagsOf16BitText = StringImpl::hashAndFlagsOfStaticString(0, false);
    static_assert(StringImpl::hashAndFlagsOfStaticString(0, true) == (flagsOf16BitText | StringImpl::flagIs8Bit()));
    static_assert(OBJECT_OFFSETOF(ImageStringHeader, length) == OBJECT_OFFSETOF(ImageStringHeader, characters) + sizeof(uint64_t));
    static_assert(OBJECT_OFFSETOF(ImageStringHeader, unused) == OBJECT_OFFSETOF(ImageStringHeader, length) + sizeof(uint32_t));
    auto createHeader = [&](JumpList& cannotAllocate) {
        const GPRReg next = wordAndResult;
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.nextStringHeader)), newHeader);
        jit.addPtr(TrustedImm32(sizeof(ImageStringHeader)), newHeader, next);
        cannotAllocate.append(jit.branchPtr(CCallHelpers::Above, next, Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.endOfStringHeaders))));
        jit.storePtr(next, Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.nextStringHeader)));
        jit.store32(hashAndFlags, Address(newHeader, OBJECT_OFFSETOF(ImageStringHeader, hashAndFlags)));
        jit.store32(TrustedImm32(StringImpl::refCountOfStaticString()), Address(newHeader, OBJECT_OFFSETOF(ImageStringHeader, refCount)));
        jit.storePair64(characters, length, newHeader, TrustedImm32(OBJECT_OFFSETOF(ImageStringHeader, characters)));
        jit.move(newHeader, header);
    };

    hasNoHeader.link(&jit);
    createCellOfHeaderAndReturn(jit, wordAndResult, scratch, number, cannot, [&](JumpList& cannotAllocate) {
        cannotAllocate.append(jit.branchTest32(CCallHelpers::Zero, wordAndResult, TrustedImm32(ImageString::hasListedHashFlag)));
        jit.move(wordAndResult, characters);
        jit.and32(TrustedImm32(ImageString::hashMask), characters);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.listedStrings)), hashAndFlags);
        jit.getEffectiveAddress(BaseIndex(hashAndFlags, characters, CCallHelpers::TimesFour), hashAndFlags);
        jit.load32(Address(hashAndFlags), characters);
        jit.move(characters, length);
        jit.and32(TrustedImm32(ImageString::lengthMask), length);
        cannotAllocate.append(jit.branch32(CCallHelpers::BelowOrEqual, length, TrustedImm32(1)));
        jit.urshift32(TrustedImm32(ImageString::lengthBits), characters);
        jit.add64(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.text)), characters);
        jit.load32(Address(hashAndFlags, sizeof(uint32_t)), hashAndFlags);
        jit.lshift32(TrustedImm32(StringImpl::s_flagCount), hashAndFlags);
        jit.or32(TrustedImm32(flagsOf16BitText), hashAndFlags);
        Jump is16Bit = jit.branchTest32(CCallHelpers::NonZero, wordAndResult, TrustedImm32(ImageString::is16BitFlag));
        jit.or32(TrustedImm32(StringImpl::flagIs8Bit()), hashAndFlags);
        is16Bit.link(&jit);
        createHeader(cannotAllocate);
    });

    isPlaced.link(&jit);
    createCellOfHeaderAndReturn(jit, wordAndResult, scratch, number, cannot, [&](JumpList& cannotAllocate) {
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.hashesOfPlacedConstants)), hashAndFlags);
        jit.load32(BaseIndex(hashAndFlags, number, CCallHelpers::TimesFour), hashAndFlags);
        jit.lshift32(TrustedImm32(StringImpl::s_flagCount), hashAndFlags);
        jit.or32(TrustedImm32(flagsOf16BitText | StringImpl::flagIs8Bit()), hashAndFlags);
        jit.move(wordAndResult, characters);
        jit.move(wordAndResult, length);
        jit.and32(TrustedImm32(ImagePlacedString::lengthMask), length);
        jit.urshift32(TrustedImm32(ImagePlacedString::lengthBits), characters);
        jit.add64(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.text)), characters);
        createHeader(cannotAllocate);
    });
}

static void returnStringConstant(StubAssembler& jit)
{
    const auto [number, result, address, index] = allocateConstantRegisters(jit);
    Jump isNotCreated;

    jit.zeroExtend32ToWord(number, index);
    if (jit.options().useWideReferences) {
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.wideStringCells)), address);
        jit.load64(BaseIndex(address, index, CCallHelpers::TimesEight), result);
        isNotCreated = jit.branchTest64(CCallHelpers::Zero, result);
    } else {
        static_assert(InstanceLayout::sizeOfStringCell == sizeof(uint32_t));
        jit.getEffectiveAddress(BaseIndex(instanceGPR, index, CCallHelpers::TimesFour), address);
        jit.load32(Address(address, InstanceLayout::offsetOfStringCells), result);
        isNotCreated = jit.branchTest32(CCallHelpers::Zero, result);
        decodeCell32(jit, result, result);
    }
    jit.returnToCaller();

    isNotCreated.link(&jit);
    if (!jit.options().useWideReferences) {
        JumpList cannot;
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.stringConstants)), address);
        jit.load32(BaseIndex(address, index, CCallHelpers::TimesFour), result);
        createCellOfImageStringAndReturn(jit, result, address, index, cannot);
        cannot.link(&jit);
    }
    createConstantAndReturn(jit, Entry::operationAOTStringConstant, index);
}

#if CPU(X86_64)
static constexpr StubRegister registersWrittenByMakersOfConstants[] = { StubRegister::R0, StubRegister::T9 };
#else
static constexpr StubRegister registersWrittenByMakersOfConstants[] = { StubRegister::R0, stubImmediateRegister, StubRegister::T11, StubRegister::T12 };
#endif

static void callMakerOfConstantAndReturn(StubAssembler& jit, StubKey maker, GPRReg result, NOESCAPE const Invocable<void(GPRReg number)> auto& emitNumber)
{
    const StubSignature signatureOfMaker = signatureOfConstant();
    Vector<GPRReg, 4> kept;
    for (StubRegister written : registersWrittenByMakersOfConstants) {
        if (gprOf(written) != result)
            kept.append(gprOf(written));
    }

    jit.emitFunctionPrologue();
    jit.preserving(kept.span(), [&] {
        emitNumber(*signatureOfMaker.immediate);
        jit.callStub(maker);
        jit.move(signatureOfMaker.firstResult.gpr(), result);
    });
    jit.emitFunctionEpilogueWithEmptyFrame();
}

static void returnConstantInRegisterOfKey(StubAssembler& jit, CreatedConstant constant)
{
    const GPRReg numberAndResult = jit.result();
    const OwnedScratchRegister ownedScratch(jit);
    const GPRReg word = ownedScratch;
    RELEASE_ASSERT(numberAndResult == jit.immediate() && noOverlap(numberAndResult, word, instanceGPR, cellCageBaseGPR));
    const bool isNarrow = !jit.options().useWideReferences;
    JumpList isNotCreated;

    auto returnCellAt = [&](BaseIndex address) {
        if (isNarrow) {
            jit.load32(address, word);
            isNotCreated.append(jit.branchTest32(CCallHelpers::Zero, word));
            decodeCell32(jit, word, numberAndResult);
        } else {
            jit.load64(address, word);
            isNotCreated.append(jit.branchTest64(CCallHelpers::Zero, word));
            jit.move(word, numberAndResult);
        }
        jit.returnToCaller();
    };
    auto returnCellInTableAt = [&](int32_t offsetOfTable) {
        jit.loadPtr(Address(instanceGPR, offsetOfTable), word);
        returnCellAt(BaseIndex(word, numberAndResult, isNarrow ? CCallHelpers::TimesFour : CCallHelpers::TimesEight));
    };
    switch (constant) {
    case CreatedConstant::String:
        static_assert(InstanceLayout::sizeOfStringCell == sizeof(uint32_t));
        if (isNarrow)
            returnCellAt(BaseIndex(instanceGPR, numberAndResult, CCallHelpers::TimesFour, InstanceLayout::offsetOfStringCells));
        else
            returnCellInTableAt(AOT_INSTANCE_OFFSET(runtime.constants.wideStringCells));
        break;
    case CreatedConstant::Key:
        returnCellInTableAt(isNarrow ? AOT_INSTANCE_OFFSET(runtime.constants.keyCells) : AOT_INSTANCE_OFFSET(runtime.constants.wideKeyCells));
        break;
    }

    isNotCreated.link(&jit);
    callMakerOfConstantAndReturn(jit, createConstant(constant), numberAndResult, [&](GPRReg number) {
        jit.move(numberAndResult, number);
    });
    jit.returnToCaller();
}

StubSignature signatureOfStoreStringConstant(StubKey key)
{
    const GPRReg object = key.operandRegister().value_or(gprOf(firstStubOperandRegister));
    const GPRReg number = gprOf(isARM64() ? stubImmediateRegister : StubRegister::T12);
    StubSignature signature = StubSignature::withoutResult({ object });
    signature.immediate = number != object ? number : gprOf(StubRegister::T10);
    return signature;
}

void generateStoreStringConstant(StubAssembler& jit)
{
    const GPRReg object = jit.operand(0);
    const GPRReg number = jit.immediate();
    const Address word(object, static_cast<int32_t>(jit.key().count() * sizeof(uint64_t)));
    const OwnedScratchRegister ownedScratch(jit);
    const GPRReg cell = ownedScratch;
    Jump isNotCreated;

    if (jit.options().useWideReferences) {
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.wideStringCells)), cell);
        jit.load64(BaseIndex(cell, number, CCallHelpers::TimesEight), cell);
        isNotCreated = jit.branchTest64(CCallHelpers::Zero, cell);
    } else {
        jit.load32(BaseIndex(instanceGPR, number, CCallHelpers::TimesFour, InstanceLayout::offsetOfStringCells), cell);
        isNotCreated = jit.branchTest32(CCallHelpers::Zero, cell);
        decodeCell32(jit, cell, cell);
    }
    jit.store64(cell, word);
    jit.returnToCaller();

    isNotCreated.link(&jit);
    callMakerOfConstantAndReturn(jit, createConstant(CreatedConstant::String), number, [&](GPRReg numberOfMaker) {
        jit.move(number, numberOfMaker);
    });
    jit.store64(number, word);
    jit.returnToCaller();
}

void loadStringConstantsAndJump(StubAssembler& jit, std::span<const GPRReg> numbers, StubKey target)
{
    loadStringConstantsAndContinue(jit, numbers, scopedLambda<void()>([&] { jit.jumpToStub(target); }));
}

void loadStringConstantsAndContinue(StubAssembler& jit, std::span<const GPRReg> numbers, const ScopedLambda<void()>& body)
{
    struct LateConstant {
        Jump isNotCreated;
        GPRReg number;
        Label isLoaded;
    };

    const bool isNarrow = !jit.options().useWideReferences;
    Vector<LateConstant, 2> lateConstants;
    for (GPRReg number : numbers) {
        const OwnedScratchRegister ownedScratch(jit);
        const GPRReg word = ownedScratch;
        RELEASE_ASSERT(noOverlap(number, word, instanceGPR, cellCageBaseGPR));
        Jump isNotCreated;
        if (isNarrow) {
            jit.load32(BaseIndex(instanceGPR, number, CCallHelpers::TimesFour, InstanceLayout::offsetOfStringCells), word);
            isNotCreated = jit.branchTest32(CCallHelpers::Zero, word);
            decodeCell32(jit, word, number);
        } else {
            jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.constants.wideStringCells)), word);
            jit.load64(BaseIndex(word, number, CCallHelpers::TimesEight), word);
            isNotCreated = jit.branchTest64(CCallHelpers::Zero, word);
            jit.move(word, number);
        }
        lateConstants.append({ isNotCreated, number, jit.label() });
    }
    body();

    for (const LateConstant& late : lateConstants) {
        late.isNotCreated.link(&jit);
        callMakerOfConstantAndReturn(jit, createConstant(CreatedConstant::String), late.number, [&](GPRReg number) {
            jit.move(late.number, number);
        });
        jit.jump().linkTo(late.isLoaded, &jit);
    }
}

void generateCreateConstant(StubAssembler& jit)
{
    if (jit.key().operandRegister())
        return returnConstantInRegisterOfKey(jit, static_cast<CreatedConstant>(jit.key().form()));
    switch (static_cast<CreatedConstant>(jit.key().form())) {
    case CreatedConstant::String:
        return returnStringConstant(jit);
    case CreatedConstant::Key:
        if (jit.options().useWideReferences)
            return returnCellFromTable(jit, AOT_INSTANCE_OFFSET(runtime.constants.wideKeyCells), CellReference::Wide, Entry::operationAOTKeyConstant);
        return returnCellFromTable(jit, AOT_INSTANCE_OFFSET(runtime.constants.keyCells), CellReference::Narrow, Entry::operationAOTKeyConstant);
    }
    RELEASE_ASSERT_NOT_REACHED();
}

StubSignature signatureOfBuiltinCell(StubKey key)
{
#if CPU(X86_64)
    if (key.immediate())
        return signatureOfConstant().fillingKeptRegisterInFront(X86Registers::ecx);
#else
    UNUSED_PARAM(key);
#endif
    return signatureOfConstant();
}

void generateBuiltinCell(StubAssembler& jit)
{
    constexpr int32_t offsetOfTable = AOT_INSTANCE_PREFIX_OFFSET(builtinCells);
    std::optional<uint32_t> number = jit.key().immediate();
    if (!number) {
        returnCellFromTable(jit, offsetOfTable, CellReference::Wide, Entry::operationAOTBuiltinCell);
        return;
    }
    const GPRReg result = jit.result();

    jit.loadPtr(Address(instanceGPR, offsetOfTable), result);
    jit.load64(Address(result, safeCast<int32_t>(*number * sizeof(JSCell*))), result);
    Jump isNotCreated = jit.branchTest64(CCallHelpers::Zero, result);
    jit.returnToCaller();

    isNotCreated.link(&jit);
    jit.jumpToStubTakingImmediate();
}

StubSignature signatureOfCreateConstantAtSite(StubKey key)
{
    StubSignature signature = StubSignature::withGPRResult({ });
    signature.firstResult = key.operandRegister().value_or(GPRInfo::returnValueGPR);
    return signature;
}

static StubKey makerOfConstantAtSite(ConstantAtSite constant)
{
    switch (constant) {
    case ConstantAtSite::String:
        return createConstant(CreatedConstant::String);
    case ConstantAtSite::Key:
        return createConstant(CreatedConstant::Key);
    case ConstantAtSite::BuiltinCell:
        return builtinCell();
    }
    RELEASE_ASSERT_NOT_REACHED();
}

void generateCreateConstantAtSite(StubAssembler& jit)
{
    const auto constant = static_cast<ConstantAtSite>(jit.key().form());
    const GPRReg result = jit.result();

    callMakerOfConstantAndReturn(jit, makerOfConstantAtSite(constant), result, [&](GPRReg number) {
        jit.load32(ReturnAddressToLookAt::load(jit, fp, number).at(offsetOfNumberBehindCall), number);
    });
#if CPU(ARM64)
    jit.add64(TrustedImm32(sizeof(uint32_t)), CCallHelpers::linkRegister);
#endif
    jit.returnToCaller();
}

StubSignature signatureOfGetGlobalBinding(StubKey)
{
    return signatureOfConstant();
}

void loadValueAtLocationOfGlobalBinding(StubAssembler& jit, bool seesScriptBindings, GPRReg record, GPRReg global, GPRReg result, JumpList& cannot)
{
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(globalObject)), global);
    jit.load32(Address(global, JSCell::structureIDOffset()), result);
    cannot.append(jit.branch32(CCallHelpers::NotEqual, result, Address(record, OBJECT_OFFSETOF(GlobalBinding, structureID))));
    if (seesScriptBindings) {
        jit.load32(Address(global, JSGlobalObject::globalLexicalBindingEpochOffset()), result);
        cannot.append(jit.branch32(CCallHelpers::NotEqual, result, Address(record, OBJECT_OFFSETOF(GlobalBinding, lexicalBindingEpoch))));
    }
    jit.load64(Address(record, OBJECT_OFFSETOF(GlobalBinding, location)), record);
    Jump isAddress = jit.branch64(CCallHelpers::GreaterThanOrEqual, record, TrustedImm32(0));
    jit.loadPtr(Address(global, JSObject::butterflyOffset()), global);
    jit.add64(global, record);
    isAddress.link(&jit);
    jit.load64(Address(record), result);
    cannot.append(jit.branchTest64(CCallHelpers::Zero, result));
}

void generateGetGlobalBinding(StubAssembler& jit)
{
    const auto scope = static_cast<GlobalBindingScope>(jit.key().form());
    const GPRReg result = jit.result();
#if CPU(X86_64)
    const GPRReg number = jit.allocateScratch(stubImmediateRegister);
    jit.zeroExtend32ToWord(jit.immediate(), number);
#else
    const GPRReg number = jit.immediate();
#endif
    const GPRReg record = jit.allocateScratch(StubRegister::T10);
    const GPRReg global = jit.allocateScratch(StubRegister::T11);
    JumpList callsOperation;

    static_assert(sizeof(GlobalBinding) == 3 * sizeof(uint64_t));
    jit.getEffectiveAddress(BaseIndex(number, number, CCallHelpers::TimesTwo), record);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.bindings.globalBindings)), result);
    jit.getEffectiveAddress(BaseIndex(result, record, CCallHelpers::TimesEight), record);
    jit.load64(Address(record, OBJECT_OFFSETOF(GlobalBinding, constant)), result);
    Jump isNoConstant = jit.branchTest64(CCallHelpers::Zero, result);
    jit.returnToCaller();

    isNoConstant.link(&jit);
    loadValueAtLocationOfGlobalBinding(jit, scope == GlobalBindingScope::ScriptsAndGlobalObject, record, global, result, callsOperation);
    jit.returnToCaller();

    callsOperation.link(&jit);
    Entry operation = scope == GlobalBindingScope::ScriptsAndGlobalObject ? Entry::operationAOTGetGlobalBinding : Entry::operationAOTGetGlobalObjectBinding;
    jit.callOperationAndReturn(operation, { .saves = OperationCall::Saves::CallerSavedRegisters, .secondArgumentIn = number });
}

StubSignature signatureOfSetGlobalBinding(StubKey)
{
    StubSignature signature = StubSignature::withoutResult({ gprOf(StubRegister::A2) });
    signature.immediate = gprOf(StubRegister::A1);
    return signature;
}

void generateSetGlobalBinding(StubAssembler& jit)
{
    static constexpr Entry operations[] = { Entry::operationAOTSetGlobalBinding, Entry::operationAOTSetGlobalBindingSloppy, Entry::operationAOTSetGlobalObjectBinding, Entry::operationAOTSetGlobalObjectBindingSloppy };
    static_assert(setGlobalBinding(GlobalBindingScope::ScriptsAndGlobalObject, true).form() == 0 && setGlobalBinding(GlobalBindingScope::GlobalObject, false).form() == 3);
    const auto scope = static_cast<GlobalBindingScope>(jit.key().form() / 2);
    const GPRReg value = jit.operand(0);
    const GPRReg number = jit.immediate();
    const GPRReg record = jit.allocateScratch(StubRegister::T10);
    const GPRReg word = jit.allocateScratch(StubRegister::T11);
    const GPRReg global = jit.allocateScratch(StubRegister::T14);
    RELEASE_ASSERT(noOverlap(value, number, record, word, global, instanceGPR));
    JumpList callsOperation;

    static_assert(sizeof(GlobalBinding) == 3 * sizeof(uint64_t));
    jit.getEffectiveAddress(BaseIndex(number, number, CCallHelpers::TimesTwo), record);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.bindings.globalBindings)), word);
    jit.getEffectiveAddress(BaseIndex(word, record, CCallHelpers::TimesEight), record);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(globalObject)), global);
    jit.load32(Address(global, JSCell::structureIDOffset()), word);
    callsOperation.append(jit.branch32(CCallHelpers::NotEqual, word, Address(record, OBJECT_OFFSETOF(GlobalBinding, structureID))));
    if (scope == GlobalBindingScope::ScriptsAndGlobalObject) {
        jit.load32(Address(global, JSGlobalObject::globalLexicalBindingEpochOffset()), word);
        callsOperation.append(jit.branch32(CCallHelpers::NotEqual, word, Address(record, OBJECT_OFFSETOF(GlobalBinding, lexicalBindingEpoch))));
    }
    jit.load64(Address(record, OBJECT_OFFSETOF(GlobalBinding, location)), record);
    Jump isAddress = jit.branch64(CCallHelpers::GreaterThanOrEqual, record, TrustedImm32(0));
    jit.loadPtr(Address(global, JSObject::butterflyOffset()), word);
    jit.add64(word, record);
    isAddress.link(&jit);
    jit.store64(value, Address(record));
    returnAfterStoring(jit, global, value);

    callsOperation.link(&jit);
    jit.callOperationAndReturn(operations[jit.key().form()], { .returns = OperationCall::Returns::Void, .saves = OperationCall::Saves::CallerSavedRegisters, .secondArgumentIn = number, .thirdArgumentIn = value });
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
