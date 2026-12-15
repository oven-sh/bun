/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStubsCalls.h"

#if ENABLE(AOT)

#include "AOTArrayAllocationProfile.h"
#include "AOTCellFormat.h"
#include "AOTInstance.h"
#include "AOTPoisonedCell.h"
#include "AOTSavedCodeAddresses.h"
#include "AOTSlimClosure.h"
#include "AOTStubFrames.h"
#include "AOTStubHelpers.h"
#include "AOTStubProgramTables.h"
#include "AOTStubsCallAdapters.h"
#include "AOTStubsCallFrames.h"
#include "AOTStubsCallHost.h"
#include "AOTStubsCallLists.h"
#include "AOTStubsClosures.h"
#include "AOTStubsExceptions.h"
#include "AOTStubsOperations.h"
#include "BaselineJITRegisters.h"
#include "CallFrame.h"
#include "CellState.h"
#include "CompleteSubspace.h"
#include "FunctionExecutable.h"
#include "FunctionRareData.h"
#include "InternalFunction.h"
#include "JSArrayBufferView.h"
#include "JSBoundFunction.h"
#include "JSCellButterfly.h"
#include "JSFunction.h"
#include "LocalAllocator.h"
#include "MarkedSpace.h"
#include "NativeExecutable.h"
#include "StackAlignment.h"
#include "StackManager.h"

namespace JSC { namespace AOT {

static constexpr int64_t isNotCallableMask = static_cast<int64_t>(1ULL << ClosureWord::isNotCallableBit);
static constexpr int32_t offsetOfStackWordsAtEntry = static_cast<int32_t>(offsetOfStackWordsFromFrame) - static_cast<int32_t>(prologueStackPointerDelta());

static constexpr Address boundTarget { calleeGPR, JSBoundFunction::offsetOfTargetFunction() };
static constexpr Address boundThis { calleeGPR, JSBoundFunction::offsetOfBoundThis() };
static constexpr Address numberOfBoundArguments { calleeGPR, JSBoundFunction::offsetOfBoundArgsLength() };

StubSignature callConventionSignature(std::initializer_list<StubRegister> operands)
{
    StubSignature signature;
    signature.usesCallConvention = true;
    for (StubRegister operand : operands)
        signature.addOperand(gprOf(operand));
    signature.result = StubResult::GPR;
    signature.firstResult = GPRInfo::returnValueGPR;
    return signature;
}

StubSignature callConventionSignatureWithCount()
{
    StubSignature signature = callConventionSignature({ });
    signature.addOperand(countGPR);
    return signature;
}

StubSignature signatureOfCallValue(StubKey)
{
    StubSignature signature = callConventionSignature({ });
    if constexpr (isX86_64()) {
        static_assert(!isX86_64() || thisGPR == GPRInfo::returnValueGPR);
        signature.filledOutOfResultInFront = calleeGPR;
        signature.movedIntoResultInFront = gprOf(StubRegister::A2);
    }
    return signature;
}

StubSignature signatureOfCallValueWithoutThis(StubKey)
{
    StubSignature signature = callConventionSignature({ });
    if constexpr (isX86_64())
        signature.filledOutOfResultInFront = calleeGPR;
    return signature;
}
StubSignature signatureOfCallValueCell(StubKey) { return callConventionSignature({ }); }
StubSignature signatureOfCallValueCellWithoutThis(StubKey) { return callConventionSignature({ }); }
StubSignature signatureOfCallValueFunctionOfEngine(StubKey) { return callConventionSignature({ }); }
StubSignature signatureOfCallValueCellBehindSlimTest(StubKey) { return callConventionSignature({ }); }
StubSignature signatureOfCallValueLending(StubKey) { return callConventionSignature({ }); }
StubSignature signatureOfCallValueWithCount(StubKey) { return callConventionSignatureWithCount(); }
StubSignature signatureOfCallCellWithCount(StubKey) { return callConventionSignatureWithCount(); }
StubSignature signatureOfCallNotClosureWithCount(StubKey) { return callConventionSignatureWithCount(); }
StubSignature signatureOfCallBoundFunction(StubKey) { return callConventionSignatureWithCount(); }
StubSignature signatureOfConstructValue(StubKey) { return callConventionSignatureWithCount(); }
StubSignature signatureOfCallEngineCallee(StubKey) { return callConventionSignatureWithCount(); }
StubSignature signatureOfCallEngineFunction(StubKey) { return callConventionSignatureWithCount(); }

StubSignature signatureOfResolveCallValue(StubKey)
{
    StubSignature signature;
    signature.addOperand(calleeGPR);
    signature.result = StubResult::GPR;
    signature.firstResult = gprOf(closureWordRegister);
    return signature;
}

CallRegisters CallRegisters::allocate(StubAssembler& jit)
{
    const GPRReg word = jit.clobberRegister(StubRegister::T11);
    const GPRReg scratch = jit.clobberRegister(StubRegister::T13);
    auto allocateUnlessTaken = [&](StubRegister stubRegister) {
        const GPRReg reg = gprOf(stubRegister);
        return reg == word || reg == scratch ? reg : jit.allocateScratch(stubRegister);
    };
    const GPRReg target = allocateUnlessTaken(callTargetRegister);
    const GPRReg temporary = allocateUnlessTaken(callTemporaryRegister);
    return { word, scratch, target, temporary };
}

ClosureHeaderBranches branchIfNotPlainClosureHeader(StubAssembler& jit, GPRReg structureID, GPRReg scratch)
{
    static_assert(!JSCell::structureIDOffset() && sizeof(StructureID) == sizeof(uint32_t));
#if CPU(ARM64)
    jit.load32(Address(instanceGPR, AOT_INSTANCE_OFFSET(slimClosureHeaders[0])), scratch);
    Jump isSlim = jit.branch32(CCallHelpers::Equal, structureID, scratch);
    jit.load32(Address(instanceGPR, AOT_INSTANCE_OFFSET(closures.closureHeaders[0])), scratch);
    return { isSlim, jit.branch32(CCallHelpers::NotEqual, structureID, scratch) };
#else
    UNUSED_PARAM(scratch);
    Jump isSlim = jit.branch32(CCallHelpers::Equal, structureID, Address(instanceGPR, AOT_INSTANCE_OFFSET(slimClosureHeaders[0])));
    return { isSlim, jit.branch32(CCallHelpers::NotEqual, structureID, Address(instanceGPR, AOT_INSTANCE_OFFSET(closures.closureHeaders[0]))) };
#endif
}

void loadClosureWordOfThisRealm(StubAssembler& jit, GPRReg closure, const CallRegisters& registers, JumpList& isNotClosureOfThisRealm)
{
    ASSERT(noOverlap(closure, registers.word, registers.scratch));
    auto appendUnlessOfThisRealm = [&] {
        loadStructure(jit, closure, registers.scratch);
        isNotClosureOfThisRealm.append(branchIfNotOfThisRealm(jit, registers.scratch));
    };
    jit.load8(Address(closure, JSCell::typeInfoTypeOffset()), registers.scratch);
    Jump isFull = jit.branch32(CCallHelpers::Equal, registers.scratch, TrustedImm32(CompiledClosureType));
    jit.sub32(TrustedImm32(SlimClosureType), registers.scratch);
    isNotClosureOfThisRealm.append(jit.branch32(CCallHelpers::Above, registers.scratch, TrustedImm32(SlimClosureWithPropertiesType - SlimClosureType)));
    if (!jit.options().hasOneInstance)
        appendUnlessOfThisRealm();
    loadSlimClosureWord(jit, closure, registers.word);
    Jump hasWord = jit.jump();

    isFull.link(&jit);
    appendUnlessOfThisRealm();
    jit.load64(Address(closure, offsetOfClosureEntry), registers.word);
    hasWord.link(&jit);
}

Jump branchUnlessWordBorrows(StubAssembler& jit, GPRReg word, GPRReg scratch, unsigned lentArguments)
{
    static_assert(ClosureWord::functionShift == 32 && ClosureWord::borrowsArgumentShift >= ClosureWord::functionShift);
    ASSERT(lentArguments && !(lentArguments >> ClosureWord::numberOfBorrowedArguments) && word != scratch);
    const TrustedImm32 borrowsAll(static_cast<int32_t>(lentArguments << (ClosureWord::borrowsArgumentShift - ClosureWord::functionShift)));
    jit.urshift64(word, TrustedImm32(ClosureWord::functionShift), scratch);
    jit.and32(borrowsAll, scratch);
    return jit.branch32(CCallHelpers::NotEqual, scratch, borrowsAll);
}

void emitFillMissingArgumentRegisters(StubAssembler& jit, unsigned count)
{
    for (unsigned i = count; i < numberOfArgumentGPRs; ++i)
        jit.move(TrustedImm64(JSValue::ValueUndefined), argumentGPR(i));
}

void emitFillMissingArgumentRegisters(StubAssembler& jit, GPRReg count, GPRReg scratch)
{
    jit.move(TrustedImm64(JSValue::ValueUndefined), scratch);
    for (unsigned i = 0; i < numberOfArgumentGPRs; ++i)
        jit.moveConditionally32(CCallHelpers::Above, count, TrustedImm32(i), argumentGPR(i), scratch, argumentGPR(i));
}

static void emitFillArgumentRegistersUnlessEveryOneIsPassed(StubAssembler& jit, GPRReg scratch)
{
    Jump everyOneIsPassed = jit.branch32(CCallHelpers::AboveOrEqual, countGPR, TrustedImm32(numberOfArgumentGPRs));
    emitFillMissingArgumentRegisters(jit, countGPR, scratch);
    everyOneIsPassed.link(&jit);
}

static Jump branchIfWordRefusesCount(StubAssembler& jit, GPRReg word, unsigned count, GPRReg scratch)
{
#if CPU(ARM64)
    constexpr unsigned logOfNegatedNumberTag = 49;
    static_assert(JSValue::NumberTag == static_cast<int64_t>(0 - (1ull << logOfNegatedNumberTag)));
    uint64_t sizeOfAcceptedWords = (1ull << 63) - static_cast<uint64_t>(ClosureWord::minWordOfCalleeTaking(count));
    if (hasOneBitSet(sizeOfAcceptedWords)) {
        jit.m_assembler.cmp<64>(word, GPRInfo::numberTagRegister, ARM64Assembler::LSL, getLSBSet(sizeOfAcceptedWords) - logOfNegatedNumberTag);
        return jit.branchOnFlags(static_cast<CCallHelpers::RelationalCondition>(ARM64Assembler::ConditionVC));
    }
#endif
    jit.move(TrustedImm64(ClosureWord::minWordOfCalleeTaking(count)), scratch);
    return jit.branch64(CCallHelpers::LessThan, word, scratch);
}

void emitEnterClosure(StubAssembler& jit, const CallRegisters& registers, std::optional<unsigned> count, JumpList& isNotCallable)
{
    static_assert(ClosureWord::isNotCallableBit > ClosureWord::numberOfParametersShift && ClosureWord::takesNewTargetBit < ClosureWord::numberOfParametersShift && ClosureWord::functionShift + ClosureWord::numberOfFunctionBits <= ClosureWord::numberOfParametersShift);
    if (!count) {
        isNotCallable.append(jit.branchTest64(CCallHelpers::NonZero, registers.word, TrustedImm64(isNotCallableMask)));
        emitFillArgumentRegistersUnlessEveryOneIsPassed(jit, registers.scratch);
        toCodeAddress(jit, registers.word, registers.scratch, StackIsTested::No);
        jit.farJump(registers.word, JSEntryPtrTag);
        return;
    }

    Jump notCommonCase = branchIfWordRefusesCount(jit, registers.word, *count, registers.scratch);
    Label enter = jit.label();
    jit.move(TrustedImm32(*count), countGPR);
    toCodeAddress(jit, registers.word, registers.scratch, StackIsTested::No);
    jit.farJump(registers.word, JSEntryPtrTag);

    notCommonCase.link(&jit);
    isNotCallable.append(jit.branchTest64(CCallHelpers::NonZero, registers.word, TrustedImm64(isNotCallableMask)));
    emitFillMissingArgumentRegisters(jit, *count);
    jit.jump().linkTo(enter, &jit);
}

#if CPU(X86_64)
static Jump branchIfTopByteRefusesCount(StubAssembler& jit, ptrdiff_t offsetOfWord, unsigned count)
{
    return jit.branch8(CCallHelpers::LessThan, Address(calleeGPR, offsetOfWord + ClosureWord::topByteShift / 8), TrustedImm32(ClosureWord::minTopByteOfCalleeTaking(count)));
}

static void emitEnterCodeOfWordAt(StubAssembler& jit, const CallRegisters& registers, ptrdiff_t offsetOfWord, std::optional<unsigned> count)
{
    static_assert(ClosureWord::offsetUnit == 1 && ClosureWord::numberOfOffsetBits == 32);
    jit.checkStackBeforeEnteringCallee();
    if (count)
        jit.move(TrustedImm32(*count), countGPR);
    jit.load32(Address(calleeGPR, offsetOfWord), registers.word);
    jit.add64(Address(instanceGPR, AOT_INSTANCE_OFFSET(image.code)), registers.word);
    jit.farJump(registers.word, JSEntryPtrTag);
}
#else
static Jump branchIfSlimClosureWordRefusesCount(StubAssembler& jit, const CallRegisters& registers, unsigned count)
{
    jit.load64(Address(calleeGPR, offsetOfSlimClosureWord), registers.word);
    return branchIfWordRefusesCount(jit, registers.word, count, registers.scratch);
}

static void emitEnterCodeOfWord(StubAssembler& jit, const CallRegisters& registers, std::optional<unsigned> count)
{
    if (count)
        jit.move(TrustedImm32(*count), countGPR);
    toCodeAddress(jit, registers.word, registers.scratch, StackIsTested::No);
    jit.farJump(registers.word, JSEntryPtrTag);
}
#endif

static JumpList branchUnlessFullClosureOfThisRealm(StubAssembler& jit, GPRReg scratch)
{
    JumpList otherwise;
    otherwise.append(jit.branchIfNotType(calleeGPR, CompiledClosureType));
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(globalObject)), scratch);
    otherwise.append(jit.branchPtr(CCallHelpers::NotEqual, Address(calleeGPR, JSCallee::offsetOfScopeChain()), scratch));
    return otherwise;
}

static JumpList emitEnterClosureCell(StubAssembler& jit, const CallRegisters& registers, unsigned count, JumpList& isNotCallable, [[maybe_unused]] Label& uncommonCase)
{
#if CPU(X86_64)
    Jump isNotSlim;
    if (jit.options().hasOneInstance) {
        Jump notCommonCase = branchIfTopByteRefusesCount(jit, offsetOfSlimClosureWord, count);
        emitEnterCodeOfWordAt(jit, registers, offsetOfSlimClosureWord, count);
        notCommonCase.link(&jit);
        uncommonCase = jit.label();
        if (jit.callPosition() == CallPosition::Ordinary)
            jit.bindEntry(callValueCellBehindSlimTest(count));
        isNotSlim = branchIfTopByteRefusesCount(jit, offsetOfSlimClosureWord, ClosureWord::maxNumberOfParameters);
    } else {
        if (jit.callPosition() == CallPosition::Ordinary)
            jit.bindEntry(callValueCellBehindSlimTest(count));
        jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
        isNotSlim = jit.branch32(CCallHelpers::NotEqual, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(slimClosureHeaders[0])));
        Jump notCommonCase = branchIfTopByteRefusesCount(jit, offsetOfSlimClosureWord, count);
        emitEnterCodeOfWordAt(jit, registers, offsetOfSlimClosureWord, count);
        notCommonCase.link(&jit);
        isNotCallable.append(jit.branch8(CCallHelpers::LessThan, Address(calleeGPR, offsetOfSlimClosureWord + ClosureWord::topByteShift / 8), TrustedImm32(0)));
    }
    emitFillMissingArgumentRegisters(jit, count);
    emitEnterCodeOfWordAt(jit, registers, offsetOfSlimClosureWord, count);

    isNotSlim.link(&jit);
    JumpList isNeither;
    if (jit.options().hasOneInstance)
        isNeither = branchUnlessFullClosureOfThisRealm(jit, registers.word);
    else
        isNeither.append(jit.branch32(CCallHelpers::NotEqual, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(closures.closureHeaders[0]))));
    Jump notCommonCase = branchIfTopByteRefusesCount(jit, offsetOfClosureEntry, count);
    emitEnterCodeOfWordAt(jit, registers, offsetOfClosureEntry, count);
    notCommonCase.link(&jit);
    jit.loadPtr(Address(calleeGPR, offsetOfClosureEntry), registers.word);
    emitEnterClosure(jit, registers, count, isNotCallable);
    return isNeither;
#else
    if (jit.options().hasOneInstance) {
        Jump notCommonCase = branchIfSlimClosureWordRefusesCount(jit, registers, count);
        Label enter = jit.label();
        emitEnterCodeOfWord(jit, registers, count);
        notCommonCase.link(&jit);
        jit.move(TrustedImm64(ClosureWord::minWordOfCalleeTaking(ClosureWord::maxNumberOfParameters)), registers.scratch);
        Jump isNotSlim = jit.branch64(CCallHelpers::LessThan, registers.word, registers.scratch);
        emitFillMissingArgumentRegisters(jit, count);
        jit.jump().linkTo(enter, &jit);

        isNotSlim.link(&jit);
        JumpList isNeither = branchUnlessFullClosureOfThisRealm(jit, registers.word);
        jit.loadPtr(Address(calleeGPR, offsetOfClosureEntry), registers.word);
        emitEnterClosure(jit, registers, count, isNotCallable);
        return isNeither;
    }
    jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
    auto [isSlim, isNeither] = branchIfNotPlainClosureHeader(jit, registers.word, registers.scratch);
    jit.loadPtr(Address(calleeGPR, offsetOfClosureEntry), registers.word);
    emitEnterClosure(jit, registers, count, isNotCallable);
    isSlim.link(&jit);
    jit.loadPtr(Address(calleeGPR, offsetOfSlimClosureWord), registers.word);
    emitEnterClosure(jit, registers, count, isNotCallable);
    JumpList result;
    result.append(isNeither);
    return result;
#endif
}

static Address boundArgument(unsigned index)
{
    ASSERT(index < JSBoundFunction::maxEmbeddedArgs);
    return Address(calleeGPR, JSBoundFunction::offsetOfBoundArgs() + index * sizeof(WriteBarrier<Unknown>));
}

static void emitReplaceBoundFunctionWithTarget(StubAssembler& jit)
{
    jit.load64(boundThis, thisGPR);
    jit.loadPtr(boundTarget, calleeGPR);
}

[[nodiscard]] static Jump emitCallBoundFunctionWithoutArguments(StubAssembler& jit, const CallRegisters& registers, StubKey callCell, JumpList& isEngineCallee)
{
    jit.load32(numberOfBoundArguments, registers.scratch);
    Jump hasBoundArguments = jit.branchTest32(CCallHelpers::NonZero, registers.scratch);
    jit.loadPtr(boundTarget, registers.word);
    Jump bindsCall = jit.branchPtr(CCallHelpers::Equal, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.functionPrototypeCall)));
    jit.load64(boundThis, thisGPR);
    jit.move(registers.word, calleeGPR);
    jit.jumpToStub(callCell);

    bindsCall.link(&jit);
    jit.load64(boundThis, registers.word);
    isEngineCallee.append(jit.branchIfNotCell(registers.word));
    isEngineCallee.append(branchIfNotFunctionType(jit, registers.word, registers.scratch));
    jit.move(registers.word, calleeGPR);
    return hasBoundArguments;
}

static void emitCallBoundFunction(StubAssembler& jit, const CallRegisters& registers, unsigned count, JumpList& isEngineCallee)
{
    Jump hasBoundArguments = emitCallBoundFunctionWithoutArguments(jit, registers, callValueCell(count, jit.callPosition()), isEngineCallee);
    if (count) {
        jit.move(argumentGPR(0), thisGPR);
        for (unsigned i = 1; i < count; ++i)
            jit.move(argumentGPR(i), argumentGPR(i - 1));
    } else
        jit.move(TrustedImm64(JSValue::ValueUndefined), thisGPR);
    jit.jumpToStub(callValueCell(count ? count - 1 : 0, jit.callPosition()));

    hasBoundArguments.link(&jit);
    for (unsigned bound = 1; bound <= JSBoundFunction::maxEmbeddedArgs && count + bound <= numberOfArgumentGPRs; ++bound) {
        Jump hasMore = jit.branch32(CCallHelpers::NotEqual, registers.scratch, TrustedImm32(bound));
        for (unsigned i = count; i--;)
            jit.move(argumentGPR(i), argumentGPR(i + bound));
        for (unsigned i = 0; i < bound; ++i)
            jit.load64(boundArgument(i), argumentGPR(i));
        emitReplaceBoundFunctionWithTarget(jit);
        jit.jumpToStub(callValueCell(count + bound, jit.callPosition()));
        hasMore.link(&jit);
    }
    jit.move(TrustedImm32(count), countGPR);
    jit.jumpToStub(callBoundFunction(jit.callPosition()));
}

static void emitCallNotPlainClosure(StubAssembler& jit, const CallRegisters& registers, unsigned count, JumpList& isEngineCallee, JumpList& isFunctionOfEngine)
{
    jit.linkToStub(jit.branch32(CCallHelpers::Equal, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.hostFunctionStructureID))), callHostFunction(count));
    JumpList isBoundFunction;
    isBoundFunction.append(jit.branch32(CCallHelpers::Equal, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.boundFunctionStructureID))));

    if (jit.options().hasOneInstance) {
        Jump isOther = jit.branchIfNotType(calleeGPR, SlimClosureWithPropertiesType);
        jit.loadPtr(Address(calleeGPR, JSObject::butterflyOffset()), registers.word);
        jit.load32(Address(registers.word, ReifiedSlimClosure::offsetOfFunctionIndexInButterfly()), registers.word);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(functionTables.closureWords)), registers.scratch);
        jit.load64(BaseIndex(registers.scratch, registers.word, CCallHelpers::TimesEight), registers.word);
        emitEnterClosure(jit, registers, count, isEngineCallee);
        isOther.link(&jit);
    }
    Jump isFunction = jit.branchIfType(calleeGPR, JSFunctionType);

    JumpList isNotCompiled;
    loadClosureWordOfThisRealm(jit, calleeGPR, registers, isNotCompiled);
    emitEnterClosure(jit, registers, count, isEngineCallee);

    isNotCompiled.link(&jit);
    jit.linkToStub(jit.branchIfType(calleeGPR, InternalFunctionType), callInternalFunction(CodeSpecializationKind::CodeForCall, count));
    isEngineCallee.append(jit.jump());

    isFunction.link(&jit);
    loadStructure(jit, calleeGPR, registers.word);
    jit.loadPtr(Address(registers.word, Structure::classInfoOffset()), registers.scratch);
    isBoundFunction.append(jit.branchPtr(CCallHelpers::Equal, registers.scratch, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.boundFunctionClassInfo))));
    for (Entry classInfo : { Entry::BooleanConstructorClassInfo, Entry::NumberConstructorClassInfo, Entry::StringConstructorClassInfo }) {
        jit.loadRuntimePointer(classInfo, registers.word);
        jit.linkToStub(jit.branchPtr(CCallHelpers::Equal, registers.scratch, registers.word), callInternalFunction(CodeSpecializationKind::CodeForCall, count));
    }
    if (jit.options().imageHasWebAssembly) {
        jit.loadRuntimePointer(Entry::WebAssemblyFunctionClassInfo, registers.word);
        isFunctionOfEngine.append(jit.branchPtr(CCallHelpers::Equal, registers.scratch, registers.word));
    }
    jit.loadPtr(Address(calleeGPR, JSFunction::offsetOfExecutableOrRareData()), registers.scratch);
    Jump isTagged = jit.branchTestPtr(CCallHelpers::NonZero, registers.scratch, TrustedImm32(JSFunction::rareDataTag));
    jit.linkToStub(jit.branchIfType(registers.scratch, NativeExecutableType), callHostFunction(count));
    isFunctionOfEngine.append(jit.jump());
    isTagged.link(&jit);
    jit.loadPtr(Address(registers.scratch, FunctionRareData::offsetOfExecutable() - JSFunction::rareDataTag), registers.scratch);
    jit.linkToStub(jit.branchIfType(registers.scratch, NativeExecutableType), callHostFunction(count));
    isFunctionOfEngine.append(jit.jump());

    isBoundFunction.link(&jit);
    emitCallBoundFunction(jit, registers, count, isEngineCallee);
}

#if CPU(X86_64)
static void emitEnterSlimClosure(StubAssembler& jit, const CallRegisters& registers, unsigned count, Label uncommonCase)
{
    if (!jit.options().hasOneInstance) {
        jit.jump().linkTo(uncommonCase, &jit);
        return;
    }
    branchIfTopByteRefusesCount(jit, offsetOfSlimClosureWord, count).linkTo(uncommonCase, &jit);
    emitEnterCodeOfWordAt(jit, registers, offsetOfSlimClosureWord, count);
}

static void emitEnterGeneratorFunction(StubAssembler& jit, const CallRegisters& registers, unsigned count)
{
    jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
    Jump isOtherCell = jit.branch32(CCallHelpers::NotEqual, registers.word, Address(instanceGPR, static_cast<int32_t>(AOT_INSTANCE_OFFSET(closures.closureHeaders) + closureStructureOfGeneratorFunctions(false) * sizeof(uint64_t))));
    Jump refusesCount = branchIfTopByteRefusesCount(jit, offsetOfClosureEntry, count);
    emitEnterCodeOfWordAt(jit, registers, offsetOfClosureEntry, count);
    isOtherCell.link(&jit);
    refusesCount.link(&jit);
}
#endif

static void emitCallValueCopy(StubAssembler& jit)
{
    const unsigned count = jit.key().count();
    auto entry = [&](StubKey key) {
        return key.withForm(jit.key().form());
    };
    jit.setCallPosition(CallPosition::Ordinary);
#if CPU(X86_64)
    const CallRegisters registers = CallRegisters::allocate(jit);
    JumpList isNoCell;
    jit.bindEntryBehindItsHead(entry(callValue(count)));
    isNoCell.append(jit.branchIfNotCell(calleeGPR));
    jit.bindEntry(entry(callValueCell(count)));
    const bool isDelegated = jit.key().form() == formOfDelegatedCallValue;
    if (isDelegated && jit.options().hasOneInstance)
        emitEnterGeneratorFunction(jit, registers, count);
    else if (jit.options().hasOneInstance) {
        Jump notCommonCase = branchIfTopByteRefusesCount(jit, offsetOfSlimClosureWord, count);
        emitEnterCodeOfWordAt(jit, registers, offsetOfSlimClosureWord, count);
        notCommonCase.link(&jit);
    }
    Label uncommonCase = jit.label();
    jit.jumpToStub(!isDelegated && jit.options().hasOneInstance ? callValueCellBehindSlimTest(count) : callValueCell(count));

    jit.bindEntryBehindItsHead(entry(callValueWithoutThis(count)));
    isNoCell.append(jit.branchIfNotCell(calleeGPR));
    jit.bindEntry(entry(callValueCellWithoutThis(count)));
    jit.move(TrustedImm64(JSValue::ValueUndefined), thisGPR);
    if (isDelegated) {
        if (jit.options().hasOneInstance)
            emitEnterGeneratorFunction(jit, registers, count);
        jit.jump().linkTo(uncommonCase, &jit);
    } else
        emitEnterSlimClosure(jit, registers, count, uncommonCase);

    isNoCell.link(&jit);
    jit.jumpToStub(callValue(count));
#else
    jit.bindEntry(entry(callValueCellWithoutThis(count)));
    jit.jumpToStub(callValueCellWithoutThis(count));
    jit.bindEntry(entry(callValueCell(count)));
    jit.jumpToStub(callValueCell(count));
    jit.bindEntry(entry(callValueWithoutThis(count)));
    jit.jumpToStub(callValueWithoutThis(count));
    jit.bindEntry(entry(callValue(count)));
    jit.jumpToStub(callValue(count));
#endif
    jit.bindEntry(entry(callValueFunctionOfEngine(count)));
    jit.jumpToStub(callValueFunctionOfEngine(count));
}

void generateCallValue(StubAssembler& jit)
{
    if (isCallValueCopy(jit.key())) {
        emitCallValueCopy(jit);
        return;
    }
    jit.setCallPosition(static_cast<CallPosition>(jit.key().form()));
    const CallRegisters registers = CallRegisters::allocate(jit);
    const unsigned count = jit.key().count();
#if CPU(X86_64)
    JumpList isNoCell;
    jit.bindEntryBehindItsHead(callValue(count, jit.callPosition()));
    isNoCell.append(jit.branchIfNotCell(calleeGPR));
#else
    constexpr unsigned sizeOfMove = 4;
    while (isARM64() && (jit.m_assembler.codeSize() + sizeOfMove) % 16)
        jit.nop();
    jit.bindEntry(callValueCellWithoutThis(count, jit.callPosition()));
    jit.move(TrustedImm64(JSValue::ValueUndefined), thisGPR);
    RELEASE_ASSERT(!isARM64() || !(jit.m_assembler.codeSize() % 16));
#endif
    jit.bindEntry(callValueCell(count, jit.callPosition()));
    Label isCell = jit.label();

    JumpList isEngineCallee;
    JumpList isFunctionOfEngine;
    Label uncommonCase = isCell;
    emitEnterClosureCell(jit, registers, count, isEngineCallee, uncommonCase).link(&jit);
    if (jit.options().hasOneInstance)
        jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
    emitCallNotPlainClosure(jit, registers, count, isEngineCallee, isFunctionOfEngine);

    isEngineCallee.link(&jit);
    jit.move(TrustedImm32(count), countGPR);
    jit.jumpToStub(callEngineCallee());

    isFunctionOfEngine.link(&jit);
    jit.bindEntry(callValueFunctionOfEngine(count, jit.callPosition()));
    jit.move(TrustedImm32(count), countGPR);
    jit.jumpToStub(callEngineFunction());

#if CPU(X86_64)
    jit.bindEntryBehindItsHead(callValueWithoutThis(count, jit.callPosition()));
    isNoCell.append(jit.branchIfNotCell(calleeGPR));
    jit.bindEntry(callValueCellWithoutThis(count, jit.callPosition()));
    jit.move(TrustedImm64(JSValue::ValueUndefined), thisGPR);
    emitEnterSlimClosure(jit, registers, count, uncommonCase);
    isNoCell.link(&jit);
#else
    jit.bindEntry(callValueWithoutThis(count, jit.callPosition()));
    jit.move(TrustedImm64(JSValue::ValueUndefined), thisGPR);
    jit.bindEntry(callValue(count, jit.callPosition()));
    jit.branchIfCell(calleeGPR).linkTo(isCell, &jit);
#endif
    jit.callOperationAndReturn(Entry::operationAOTThrowUnlessCallable, { .returns = OperationCall::Returns::Void, .secondArgumentIn = calleeGPR });
}

template<typename Functor>
static void preservingOperandsOfCall(StubAssembler& jit, const Functor& functor)
{
#if CPU(ARM64)
    static_assert(numberOfArgumentGPRs == 8);
    jit.preserving({ thisGPR, calleeGPR, argumentGPR(0), argumentGPR(1), argumentGPR(2), argumentGPR(3), argumentGPR(4), argumentGPR(5), argumentGPR(6), argumentGPR(7) }, functor);
#else
    static_assert(numberOfArgumentGPRs == 4);
    jit.preserving({ thisGPR, calleeGPR, argumentGPR(0), argumentGPR(1), argumentGPR(2), argumentGPR(3) }, functor);
#endif
}

static void emitMarkEnvironmentEscaped(StubAssembler& jit, GPRReg environment)
{
    const Address byteWithEscapeMark(environment, offsetOfEnvironmentShapeHighByte);
#if CPU(X86_64)
    jit.or8(TrustedImm32(environmentIsEscapedBit), byteWithEscapeMark);
#else
    const OwnedScratchRegister ownedScratch(jit);
    const GPRReg byte = ownedScratch;
    jit.load8(byteWithEscapeMark, byte);
    jit.or32(TrustedImm32(environmentIsEscapedBit), byte);
    jit.store8(byte, byteWithEscapeMark);
#endif
}

static void emitMarkEnvironmentsThatLentClosureHolds(StubAssembler& jit, GPRReg closure, GPRReg captureCounts, GPRReg numberOfReferencesLeft, GPRReg held, JumpList& holdsClosureOfFrame)
{
    static_assert(CaptureCounts { 1, 0 }.encoded() == 1 && CaptureCounts { 14, 0 }.encoded() < 1 << 4);
    ASSERT(noOverlap(closure, captureCounts, numberOfReferencesLeft, held));
    jit.and32(TrustedImm32((1 << 4) - 1), captureCounts, numberOfReferencesLeft);
    Jump holdsNoReference = jit.branchTest32(CCallHelpers::Zero, numberOfReferencesLeft);
    Label previousReference = jit.label();
    jit.sub32(TrustedImm32(1), numberOfReferencesLeft);
    jit.load64(BaseIndex(closure, numberOfReferencesLeft, CCallHelpers::TimesEight, offsetOfSlimClosureCaptures), held);
    JumpList isNoEnvironment;
    isNoEnvironment.append(jit.branchIfNotCell(held));
    isNoEnvironment.append(jit.branchTest64(CCallHelpers::Zero, held));
    holdsClosureOfFrame.append(jit.branch8(CCallHelpers::Equal, Address(held, JSCell::cellStateOffset()), TrustedImm32(frameCellState)));
    isNoEnvironment.append(jit.branchIfNotType(held, CompiledEnvironmentType));
    emitMarkEnvironmentEscaped(jit, held);
    isNoEnvironment.link(&jit);
    jit.branchTest32(CCallHelpers::NonZero, numberOfReferencesLeft).linkTo(previousReference, &jit);
    holdsNoReference.link(&jit);
}

static void emitCopyLentClosure(StubAssembler& jit, const CallRegisters& registers, GPRReg closure, JumpList& slow)
{
    static_assert(CaptureCounts { 0, 1 }.encoded() == 1 << 4);
    static_assert(SlimClosure::allocationSize(0) == MarkedSpace::sizeStep && SlimClosure::allocationSize(2) == 2 * MarkedSpace::sizeStep);
    static_assert(sizeOfClosureInFrame(offsetOfSlimClosureCaptures, 1) == 2 * MarkedSpace::sizeStep && sizeOfClosureInFrame(offsetOfSlimClosureCaptures, 2) > 2 * MarkedSpace::sizeStep);
    static_assert((ClosureRequest::maxSlimClosureCaptures + 1) / 2 < ClosureWords::numberOfSlimClosureAllocators);
    const GPRReg cell = registers.word;
    const GPRReg allocator = registers.scratch;
    const GPRReg scratch = jit.clobberRegister(countGPR);
    ASSERT(noOverlap(closure, cell, allocator, scratch, instanceGPR));

    const GPRReg function = cell;
    const GPRReg held = allocator;
    jit.load32(Address(closure, offsetOfSlimClosureWord + sizeof(uint32_t)), function);
    jit.and32(TrustedImm32(ClosureWord::functionMask), function);
    loadAddressOfClosureFacts(jit, function, scratch);
    jit.load8(Address(scratch, OBJECT_OFFSETOF(ClosureFacts, captureCounts)), function);
    slow.append(jit.branch32(CCallHelpers::Equal, function, TrustedImm32(countsAreListed)));
    emitMarkEnvironmentsThatLentClosureHolds(jit, closure, function, scratch, held, slow);
    jit.add32(TrustedImm32(1 << 4), function);
    jit.urshift32(TrustedImm32(5), function);
    jit.getEffectiveAddress(BaseIndex(instanceGPR, function, CCallHelpers::TimesEight), allocator);
    jit.loadPtr(Address(allocator, AOT_INSTANCE_OFFSET(closures.slimClosureAllocators)), allocator);
    allocateCell(jit, cell, allocator, scratch, slow);

    const GPRReg offset = scratch;
    const GPRReg copied = allocator;
    jit.load32(Address(allocator, LocalAllocator::offsetOfCellSize()), offset);
    Label previousWord = jit.label();
    jit.sub32(TrustedImm32(sizeof(uint64_t)), offset);
    jit.load64(BaseIndex(closure, offset, CCallHelpers::TimesOne), copied);
    jit.store64(copied, BaseIndex(cell, offset, CCallHelpers::TimesOne));
    jit.branchTest32(CCallHelpers::NonZero, offset).linkTo(previousWord, &jit);
    jit.store8(TrustedImm32(static_cast<int32_t>(CellState::DefinitelyWhite)), Address(cell, JSCell::cellStateOffset()));
    fenceAfterAllocation(jit);
    jit.move(cell, closure);
}

static void emitMoveLentClosuresToHeap(StubAssembler& jit, const CallRegisters& registers, unsigned lentArguments)
{
    for (unsigned argument = 0; argument < ClosureWord::numberOfBorrowedArguments; ++argument) {
        if (!(lentArguments >> argument & 1))
            continue;
        JumpList slow;
        emitCopyLentClosure(jit, registers, argumentGPR(argument), slow);
        Jump isCopied = jit.jump();

        slow.link(&jit);
        jit.emitFunctionPrologue();
        preservingOperandsOfCall(jit, [&] {
            const GPRReg A0 = jit.reuseScratch(StubRegister::A0);
            const GPRReg A1 = jit.reuseScratch(StubRegister::A1);
            jit.move(argumentGPR(argument), A1);
            jit.move(instanceGPR, A0);
            jit.callOperation(Entry::operationAOTMoveClosureToHeap, jit.reuseScratch(StubRegister::Operation));
            jit.move(GPRInfo::returnValueGPR, registers.word);
        });
        jit.emitFunctionEpilogue();
        jit.move(registers.word, argumentGPR(argument));
        isCopied.link(&jit);
    }
}

void generateCallValueLending(StubAssembler& jit)
{
    static_assert(ClosureWord::functionShift == 32 && ClosureWord::borrowsArgumentShift >= ClosureWord::functionShift);
    static_assert(numberOfSetsOfLentArguments == (1u << ClosureWord::numberOfBorrowedArguments) - 1);
    const CallRegisters registers = CallRegisters::allocate(jit);
    const unsigned count = jit.key().count();
    const unsigned lentArguments = jit.key().form() % numberOfSetsOfLentArguments + 1;
    jit.setCallPosition(static_cast<CallPosition>(jit.key().form() / numberOfSetsOfLentArguments));
    const TrustedImm32 borrowsAll(static_cast<int32_t>(lentArguments << (ClosureWord::borrowsArgumentShift - ClosureWord::functionShift)));

    jit.linkToStub(jit.branchIfNotCell(calleeGPR), callValue(count, jit.callPosition()));
    JumpList doesNotBorrow;
#if CPU(X86_64)
    if (jit.options().hasOneInstance) {
        Jump notCommonCase = branchIfTopByteRefusesCount(jit, offsetOfSlimClosureWord, count);
        jit.load32(Address(calleeGPR, offsetOfSlimClosureWord + sizeof(uint32_t)), registers.word);
        jit.and32(borrowsAll, registers.word);
        doesNotBorrow.append(jit.branch32(CCallHelpers::NotEqual, registers.word, borrowsAll));
        emitEnterCodeOfWordAt(jit, registers, offsetOfSlimClosureWord, count);
        notCommonCase.link(&jit);
    }
#else
    if (jit.options().hasOneInstance) {
        Jump notCommonCase = branchIfSlimClosureWordRefusesCount(jit, registers, count);
        doesNotBorrow.append(branchUnlessWordBorrows(jit, registers.word, registers.scratch, lentArguments));
        emitEnterCodeOfWord(jit, registers, count);
        notCommonCase.link(&jit);
    }
#endif
    jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
    auto [isSlim, isNeither] = branchIfNotPlainClosureHeader(jit, registers.word, registers.scratch);
    jit.load32(Address(calleeGPR, offsetOfClosureEntry + sizeof(uint32_t)), registers.word);
    Jump hasUpperHalf = jit.jump();
    isSlim.link(&jit);
    jit.load32(Address(calleeGPR, offsetOfSlimClosureWord + sizeof(uint32_t)), registers.word);
    hasUpperHalf.link(&jit);
    jit.and32(borrowsAll, registers.word);
    jit.linkToStub(jit.branch32(CCallHelpers::Equal, registers.word, borrowsAll), callValueCell(count, jit.callPosition()));

    isNeither.link(&jit);
    doesNotBorrow.link(&jit);
    emitMoveLentClosuresToHeap(jit, registers, lentArguments);
    jit.jumpToStub(callValueCell(count, jit.callPosition()));
}

void generateCallValueWithCount(StubAssembler& jit)
{
    jit.setCallPosition(static_cast<CallPosition>(jit.key().form()));
    const CallRegisters registers = CallRegisters::allocate(jit);
    JumpList isNotClosure;
    isNotClosure.append(jit.branchIfNotCell(calleeGPR));
    jit.bindEntry(callCellWithCount(jit.callPosition()));
#if CPU(X86_64)
    auto enterCodeOfWordAt = [&](ptrdiff_t offsetOfWord) {
        emitFillArgumentRegistersUnlessEveryOneIsPassed(jit, registers.scratch);
        emitEnterCodeOfWordAt(jit, registers, offsetOfWord, std::nullopt);
    };
    auto branchIfWordIsNotCallableAt = [&](ptrdiff_t offsetOfWord) {
        return jit.branch8(CCallHelpers::LessThan, Address(calleeGPR, offsetOfWord + ClosureWord::topByteShift / 8), TrustedImm32(0));
    };
    Jump isNotSlim;
    if (jit.options().hasOneInstance)
        isNotSlim = branchIfTopByteRefusesCount(jit, offsetOfSlimClosureWord, ClosureWord::maxNumberOfParameters);
    else {
        jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
        isNotSlim = jit.branch32(CCallHelpers::NotEqual, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(slimClosureHeaders[0])));
        isNotClosure.append(branchIfWordIsNotCallableAt(offsetOfSlimClosureWord));
    }
    enterCodeOfWordAt(offsetOfSlimClosureWord);

    isNotSlim.link(&jit);
    JumpList isNeither;
    if (jit.options().hasOneInstance)
        isNeither = branchUnlessFullClosureOfThisRealm(jit, registers.word);
    else
        isNeither.append(jit.branch32(CCallHelpers::NotEqual, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(closures.closureHeaders[0]))));
    isNotClosure.append(branchIfWordIsNotCallableAt(offsetOfClosureEntry));
    enterCodeOfWordAt(offsetOfClosureEntry);
#else
    JumpList isNeither;
    if (jit.options().hasOneInstance) {
        Jump isNotSlim = branchIfSlimClosureWordRefusesCount(jit, registers, ClosureWord::maxNumberOfParameters);
        emitFillArgumentRegistersUnlessEveryOneIsPassed(jit, registers.scratch);
        emitEnterCodeOfWord(jit, registers, std::nullopt);

        isNotSlim.link(&jit);
        isNeither = branchUnlessFullClosureOfThisRealm(jit, registers.word);
        jit.load64(Address(calleeGPR, offsetOfClosureEntry), registers.word);
        emitEnterClosure(jit, registers, std::nullopt, isNotClosure);
    } else {
        jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
        ClosureHeaderBranches branches = branchIfNotPlainClosureHeader(jit, registers.word, registers.scratch);
        isNeither.append(branches.isNeither);
        jit.load64(Address(calleeGPR, offsetOfClosureEntry), registers.word);
        emitEnterClosure(jit, registers, std::nullopt, isNotClosure);

        branches.isSlim.link(&jit);
        jit.load64(Address(calleeGPR, offsetOfSlimClosureWord), registers.word);
        emitEnterClosure(jit, registers, std::nullopt, isNotClosure);
    }
#endif

    isNeither.link(&jit);
    loadClosureWordOfThisRealm(jit, calleeGPR, registers, isNotClosure);
    emitEnterClosure(jit, registers, std::nullopt, isNotClosure);

    isNotClosure.link(&jit);
    jit.jumpToStub(callNotClosureWithCount(jit.callPosition()));
}

static void emitCallFunctionBoundToCall(StubAssembler& jit, const CallRegisters& registers, GPRReg count)
{
    Jump hasNoArguments = jit.branchTest32(CCallHelpers::Zero, count);
    jit.move(argumentGPR(0), thisGPR);
    for (unsigned i = 1; i < numberOfArgumentGPRs; ++i)
        jit.move(argumentGPR(i), argumentGPR(i - 1));
    jit.sub32(TrustedImm32(1), count);
    Jump hasStackWords = jit.branch32(CCallHelpers::AboveOrEqual, count, TrustedImm32(numberOfArgumentGPRs));
    jit.jumpToStub(callCellWithCount(jit.callPosition()));

    hasNoArguments.link(&jit);
    jit.move(TrustedImm64(JSValue::ValueUndefined), thisGPR);
    jit.jumpToStub(callCellWithCount(jit.callPosition()));

    hasStackWords.link(&jit);
    const GPRReg stackWord = registers.word;
    const GPRReg remaining = registers.scratch;
    const FPRReg moved = jit.allocateScratch(FPRInfo::fpRegT0);
    jit.addPtr(TrustedImm32(offsetOfStackWordsAtEntry), sp, stackWord);
    jit.load64(Address(stackWord), argumentGPR(numberOfArgumentGPRs - 1));
    jit.move(count, remaining);
    jit.sub32(TrustedImm32(numberOfArgumentGPRs), remaining);
    Jump hasMovedEveryWord = jit.branchTest32(CCallHelpers::Zero, remaining);
    Label next = jit.label();
    jit.loadDouble(Address(stackWord, sizeOfStackWord), moved);
    jit.storeDouble(moved, Address(stackWord));
    jit.addPtr(TrustedImm32(sizeOfStackWord), stackWord);
    jit.sub32(TrustedImm32(1), remaining);
    jit.branchTest32(CCallHelpers::NonZero, remaining).linkTo(next, &jit);
    hasMovedEveryWord.link(&jit);
    jit.jumpToStub(callCellWithCount(jit.callPosition()));
}

static void emitPrependEmbeddedArguments(StubAssembler& jit, GPRReg bound)
{
    static_assert(JSBoundFunction::maxEmbeddedArgs < numberOfArgumentGPRs);
    JumpList areInPlace;
    for (unsigned number = 1; number <= JSBoundFunction::maxEmbeddedArgs; ++number) {
        Jump hasMore;
        if (number < JSBoundFunction::maxEmbeddedArgs)
            hasMore = jit.branch32(CCallHelpers::NotEqual, bound, TrustedImm32(number));
        for (unsigned i = numberOfArgumentGPRs; i-- > number;)
            jit.move(argumentGPR(i - number), argumentGPR(i));
        for (unsigned i = 0; i < number; ++i)
            jit.load64(boundArgument(i), argumentGPR(i));
        if (number < JSBoundFunction::maxEmbeddedArgs) {
            areInPlace.append(jit.jump());
            hasMore.link(&jit);
        }
    }
    areInPlace.link(&jit);
}

static void emitCallWithBoundArgumentsInListFrame(StubAssembler& jit, const CallRegisters& registers, GPRReg count, JumpList& isEngineCallee)
{
    static_assert(!(numberOfArgumentGPRs % 2) && stackAlignmentRegisters() == 2);
    constexpr GPRReg index = argumentGPR(0);
    constexpr GPRReg word = argumentGPR(1);
    constexpr GPRReg boundArguments = argumentGPR(2);
    const GPRReg bound = registers.scratch;
    const GPRReg total = registers.word;
    const GPRReg passedArguments = registers.word;
    const GPRReg list = jit.clobberRegister(thisGPR);
    ASSERT(noOverlap(index, word, boundArguments, bound, total, list, count, calleeGPR, instanceGPR));

    isEngineCallee.append(jit.branch32(CCallHelpers::Above, total, TrustedImm32(maxArgumentsOfBoundCall)));
    emitAlignedSizeOfWords(jit, total, numberOfArgumentGPRs, list);
    jit.subPtr(sp, list, total);
    jit.subPtr(TrustedImm32(sizeof(CallerFrameAndPC)), total);
    Jump doesNotFitOnStack = jit.branchPtr(CCallHelpers::Below, total, softStackLimit());
    jit.emitFunctionPrologue();
    jit.subPtr(sp, list, list);
    jit.move(list, sp);

    jit.getEffectiveAddress(BaseIndex(list, bound, CCallHelpers::TimesEight), passedArguments);
    for (unsigned i = 0; i < numberOfArgumentGPRs; i += 2)
        jit.storePair64(argumentGPR(i), argumentGPR(i + 1), Address(passedArguments, i * sizeOfStackWord));
    Jump hasNoStackWords = jit.branch32(CCallHelpers::BelowOrEqual, count, TrustedImm32(numberOfArgumentGPRs));
    jit.move(count, index);
    jit.sub32(TrustedImm32(numberOfArgumentGPRs), index);
    emitCopyFromLastWord(jit, Address(fp, static_cast<int32_t>(offsetOfStackWordsFromFrame)), Address(passedArguments, sizeOfSpilledArgumentRegisters), index, word);
    hasNoStackWords.link(&jit);

    jit.addPtr(TrustedImm32(static_cast<int32_t>(JSBoundFunction::offsetOfBoundArgs())), calleeGPR, boundArguments);
    Jump areEmbedded = jit.branch32(CCallHelpers::BelowOrEqual, bound, TrustedImm32(JSBoundFunction::maxEmbeddedArgs));
    jit.loadPtr(Address(boundArguments), boundArguments);
    jit.addPtr(TrustedImm32(static_cast<int32_t>(JSCellButterfly::offsetOfData())), boundArguments);
    areEmbedded.link(&jit);
    jit.move(bound, index);
    emitCopyFromLastWord(jit, Address(boundArguments), Address(list), index, word);

    jit.add32(bound, count);
    for (unsigned i = 0; i < numberOfArgumentGPRs; i += 2)
        jit.loadPair64(Address(list, i * sizeOfStackWord), argumentGPR(i), argumentGPR(i + 1));
    jit.addPtr(TrustedImm32(sizeOfSpilledArgumentRegisters), list, sp);
    emitReplaceBoundFunctionWithTarget(jit);
    jit.loadStubAddress(callCellWithCount(jit.callPosition()), valueEntryGPR);
    jit.jumpToStub(callFromArgumentListFrame());

    doesNotFitOnStack.link(&jit);
    emitThrowStackOverflow(jit);
}

void generateCallNotClosureWithCount(StubAssembler& jit)
{
    jit.setCallPosition(static_cast<CallPosition>(jit.key().form()));
    const CallRegisters registers = CallRegisters::allocate(jit);
    const GPRReg count = jit.clobberOperand(0);
    const GPRReg bound = registers.scratch;
    const GPRReg total = registers.word;
    JumpList isEngineCallee;

    Jump isNotCell = jit.branchIfNotCell(calleeGPR);
    jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), registers.word);
    jit.linkToStub(jit.branch32(CCallHelpers::Equal, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.hostFunctionStructureID))), callHostFunctionWithCount());
    Jump hasOriginalStructure = jit.branch32(CCallHelpers::Equal, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.boundFunctionStructureID)));
    isEngineCallee.append(jit.branchIfNotType(calleeGPR, JSFunctionType));
    decodeStructureID(jit, registers.word);
    jit.loadPtr(Address(registers.word, Structure::classInfoOffset()), registers.word);
    isEngineCallee.append(jit.branchPtr(CCallHelpers::NotEqual, registers.word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.boundFunctionClassInfo))));
    hasOriginalStructure.link(&jit);

    jit.bindEntry(callBoundFunction(jit.callPosition()));
    Jump hasBoundArguments = emitCallBoundFunctionWithoutArguments(jit, registers, callCellWithCount(jit.callPosition()), isEngineCallee);
    emitCallFunctionBoundToCall(jit, registers, count);

    hasBoundArguments.link(&jit);
    JumpList needsListFrame;
    jit.add32(count, bound, total);
    needsListFrame.append(jit.branch32(CCallHelpers::Above, total, TrustedImm32(numberOfArgumentGPRs)));
    Jump areInButterfly = jit.branch32(CCallHelpers::Above, bound, TrustedImm32(JSBoundFunction::maxEmbeddedArgs));
    jit.move(total, count);
    emitPrependEmbeddedArguments(jit, bound);
    emitReplaceBoundFunctionWithTarget(jit);
    jit.jumpToStub(callCellWithCount(jit.callPosition()));

    areInButterfly.link(&jit);
    needsListFrame.append(jit.branchTest32(CCallHelpers::NonZero, count));
    const ArgumentList boundArguments { count, registers.word };
    jit.loadPtr(boundArgument(0), boundArguments.words);
    jit.addPtr(TrustedImm32(static_cast<int32_t>(JSCellButterfly::offsetOfData())), boundArguments.words);
    jit.move(bound, boundArguments.count);
    emitLoadArgumentRegistersFromList(jit, boundArguments);
    emitReplaceBoundFunctionWithTarget(jit);
    jit.jumpToStub(callCellWithCount(jit.callPosition()));

    needsListFrame.link(&jit);
    emitCallWithBoundArgumentsInListFrame(jit, registers, count, isEngineCallee);

    jit.linkToStub(isEngineCallee, callEngineCallee());

    isNotCell.link(&jit);
    jit.callOperationAndReturn(Entry::operationAOTThrowUnlessCallable, { .returns = OperationCall::Returns::Void, .secondArgumentIn = calleeGPR });
}

static void emitSpillArgumentsAndPushFrame(StubAssembler& jit)
{
    jit.recordClobbers(RegisterSet::macroClobberedGPRs());
    emitSpillArgumentRegisters(jit);
    jit.emitFunctionPrologue();
}

static void emitReturnFromOperationBelowSpilledArguments(StubAssembler& jit)
{
    jit.bindReturnLabel(StubFrameKind::BelowSpilledArguments);
    jit.emitFunctionEpilogue();
    emitDropSpilledArgumentRegisters(jit);
    Jump threw = jit.branchTestPtr(CCallHelpers::NonZero, GPRInfo::returnValueGPR2);
    jit.pollBeforeReturningFromNativeCode();
    jit.returnToCaller();

    threw.link(&jit);
    jit.jumpToExceptionHandler();
}

static Entry constructingOperationOf(ConstructSyntax syntax)
{
    switch (syntax) {
    case ConstructSyntax::NewExpression:
        return Entry::operationAOTConstruct;
    case ConstructSyntax::SuperCall:
        return Entry::operationAOTSuperConstruct;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static void emitConstructByOperation(StubAssembler& jit, ConstructSyntax syntax)
{
    static_assert(noOverlap(countGPR, operationArgumentGPR(1), operationArgumentGPR(2)));
    jit.move(calleeGPR, operationArgumentGPR(1));
    jit.load64(Address(fp, offsetOfStackWordFromFrame(0)), operationArgumentGPR(2));
    jit.move(countGPR, operationArgumentGPR(3));
    jit.sub32(TrustedImm32(1), operationArgumentGPR(3));
    jit.addPtr(TrustedImm32(static_cast<int32_t>(offsetOfStackWordFromFrame(1))), fp, operationArgumentGPR(4));
    jit.move(instanceGPR, operationArgumentGPR(0));
    jit.callOperation(constructingOperationOf(syntax), jit.reuseScratch(StubRegister::Operation));
    emitReturnFromOperationBelowSpilledArguments(jit);
}

static void emitConstructTemplateView(StubAssembler& jit, const CallRegisters& registers, JumpList& hasNoTemplate)
{
    const GPRReg newTarget = argumentGPR(0);
    const GPRReg given = argumentGPR(1);
    const GPRReg entry = registers.scratch;
    const GPRReg length = registers.word;
    const GPRReg view = thisGPR;
    const GPRReg record = thisGPR;
    const GPRReg allocator = argumentGPR(2);
    const GPRReg scratch = argumentGPR(3);
    const GPRReg size = jit.clobberRegister(countGPR);
    const GPRReg storage = jit.clobberRegister(calleeGPR);
    constexpr unsigned maxBytes = 1024;
    constexpr unsigned stepShift = getLSBSet(MarkedSpace::sizeStep);
    constexpr unsigned recordSizeShift = getLSBSet(sizeof(TypedArrayAllocation));
    static_assert(MarkedSpace::sizeStep == 2 * sizeof(uint64_t) && maxBytes <= MarkedSpace::largeCutoff);
    static_assert(JSArrayBufferView::offsetOfByteOffset() == JSArrayBufferView::offsetOfLength() + static_cast<ptrdiff_t>(sizeof(uint64_t)));
    auto inRecord = [&](ptrdiff_t offset) { return Address(record, AOT_INSTANCE_OFFSET(allocation.typedArrayAllocations) + offset); };

    hasNoTemplate.append(jit.branch32(CCallHelpers::NotEqual, countGPR, TrustedImm32(2)));
    hasNoTemplate.append(jit.branchIfNotInt32(given));
    jit.loadPtr(Address(newTarget, JSFunction::offsetOfExecutableOrRareData()), scratch);
    hasNoTemplate.append(jit.branchTestPtr(CCallHelpers::Zero, scratch, TrustedImm32(JSFunction::rareDataTag)));
    jit.load32(Address(scratch, FunctionRareData::offsetOfInternalFunctionAllocationProfile() + InternalFunctionAllocationProfile::offsetOfStructureID() - JSFunction::rareDataTag), scratch);
    hasNoTemplate.append(jit.branch32(CCallHelpers::NotEqual, scratch, Address(entry, OBJECT_OFFSETOF(HeirTemplate, allocationStructureID))));
    jit.zeroExtend32ToWord(given, length);
    jit.sub32(length, TrustedImm32(1), scratch);
    hasNoTemplate.append(jit.branch32(CCallHelpers::AboveOrEqual, scratch, TrustedImm32(JSArrayBufferView::fastSizeLimit)));

    JumpList isExhausted;
    jit.load64(Address(entry, OBJECT_OFFSETOF(HeirTemplate, typedArrayType)), record);
    jit.lshift64(TrustedImm32(recordSizeShift), record);
    jit.addPtr(instanceGPR, record);
    isExhausted.append(jit.branchTestPtr(CCallHelpers::Zero, inRecord(OBJECT_OFFSETOF(TypedArrayAllocation, allocator))));
    jit.load32(inRecord(OBJECT_OFFSETOF(TypedArrayAllocation, elementSize)), size);
    jit.mul32(length, size);
    jit.add32(TrustedImm32(MarkedSpace::sizeStep - 1), size);
    jit.urshift32(TrustedImm32(stepShift), size);
    isExhausted.append(jit.branch32(CCallHelpers::Above, size, TrustedImm32(maxBytes / MarkedSpace::sizeStep)));
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(allocation.primitiveAuxiliarySpace)), allocator);
    jit.loadPtr(BaseIndex(allocator, size, CCallHelpers::ScalePtr, CompleteSubspace::offsetOfAllocatorForSizeStep()), allocator);
    isExhausted.append(jit.branchTestPtr(CCallHelpers::Zero, allocator));
    allocateCell(jit, storage, allocator, scratch, isExhausted);
    jit.lshift32(TrustedImm32(stepShift), size);
    jit.getEffectiveAddress(BaseIndex(storage, size, CCallHelpers::TimesOne), allocator);
    const GPRReg cursor = allocator;
    jit.move(TrustedImm32(0), scratch);
    Label nextStep = jit.label();
    jit.subPtr(TrustedImm32(MarkedSpace::sizeStep), cursor);
    jit.storePair64(scratch, scratch, cursor, TrustedImm32(0));
    jit.branchPtr(CCallHelpers::Above, cursor, storage).linkTo(nextStep, &jit);
    jit.loadPtr(inRecord(OBJECT_OFFSETOF(TypedArrayAllocation, allocator)), allocator);
    allocateCell(jit, view, allocator, scratch, isExhausted);
    jit.load64(Address(entry, OBJECT_OFFSETOF(HeirTemplate, headerOfViews)), scratch);
    jit.store64(scratch, Address(view));
    jit.store64(TrustedImm32(0), Address(view, JSObject::butterflyOffset()));
    jit.storePtr(storage, Address(view, JSArrayBufferView::offsetOfVector()));
    jit.store64(length, Address(view, JSArrayBufferView::offsetOfLength()));
    jit.store64(TrustedImm32(0), Address(view, JSArrayBufferView::offsetOfByteOffset()));
    jit.store8(TrustedImm32(FastTypedArray), Address(view, JSArrayBufferView::offsetOfMode()));
    fenceAfterAllocation(jit);
    jit.move(view, GPRInfo::returnValueGPR);
    jit.returnToCaller();

    isExhausted.link(&jit);
    jit.loadPtr(Address(entry, OBJECT_OFFSETOF(HeirTemplate, parent)), calleeGPR);
    jit.move(TrustedImm32(2), countGPR);
    hasNoTemplate.append(jit.jump());
}

static void emitConstructTemplateSubclass(StubAssembler& jit, const CallRegisters& registers)
{
    static_assert(numberOfArgumentGPRs >= 4);
    const GPRReg newTarget = argumentGPR(0);
    const GPRReg given = jit.clobberRegister(argumentGPR(1));
    const GPRReg entry = registers.scratch;
    const GPRReg capacity = registers.word;
    const GPRReg array = jit.clobberRegister(thisGPR);
    const GPRReg allocator = jit.clobberRegister(argumentGPR(2));
    const GPRReg scratch = jit.clobberRegister(argumentGPR(3));
    RELEASE_ASSERT(noOverlap(newTarget, given, entry, capacity, array, allocator, scratch, countGPR, calleeGPR, instanceGPR));

    JumpList hasNoTemplate;
    constexpr uint32_t indexMask = (numberOfSubclassTemplates - 1) << subclassTemplateShift;
    static_assert(subclassTemplateShift > templateSubclassShift);
    jit.lshift32(newTarget, TrustedImm32(subclassTemplateShift - templateSubclassShift), entry);
    jit.and32(TrustedImm32(indexMask), entry);
    jit.addPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(classes.heirTemplates)), entry);
    hasNoTemplate.append(jit.branchPtr(CCallHelpers::NotEqual, newTarget, Address(entry, OBJECT_OFFSETOF(HeirTemplate, newTarget))));
    hasNoTemplate.append(jit.branchPtr(CCallHelpers::NotEqual, calleeGPR, Address(entry, OBJECT_OFFSETOF(HeirTemplate, parent))));
    Jump isInstance = jit.branchTest32(CCallHelpers::NonZero, Address(entry, OBJECT_OFFSETOF(HeirTemplate, numberOfWords)));
    Jump isGivenOne = jit.branch32(CCallHelpers::Equal, countGPR, TrustedImm32(2));
    hasNoTemplate.append(jit.branch32(CCallHelpers::NotEqual, countGPR, TrustedImm32(1)));
    static_assert(BASE_CONTIGUOUS_VECTOR_LEN_EMPTY | 1);
    jit.move(TrustedImm32(0), given);
    jit.move(TrustedImm32(BASE_CONTIGUOUS_VECTOR_LEN_EMPTY | 1), capacity);
    Jump hasCapacity = jit.jump();
    isGivenOne.link(&jit);
    hasNoTemplate.append(jit.branchIfNotInt32(given));
    hasNoTemplate.append(jit.branchTest32(CCallHelpers::Zero, given));
    jit.or32(TrustedImm32(1), given, capacity);
    hasNoTemplate.append(jit.branch32(CCallHelpers::Above, capacity, TrustedImm32(maxHoleArrayCapacity)));
    hasCapacity.link(&jit);
    jit.loadPtr(Address(newTarget, JSFunction::offsetOfExecutableOrRareData()), scratch);
    hasNoTemplate.append(jit.branchTestPtr(CCallHelpers::Zero, scratch, TrustedImm32(JSFunction::rareDataTag)));
    jit.load32(Address(scratch, FunctionRareData::offsetOfInternalFunctionAllocationProfile() + InternalFunctionAllocationProfile::offsetOfStructureID() - JSFunction::rareDataTag), scratch);
    hasNoTemplate.append(jit.branch32(CCallHelpers::NotEqual, scratch, Address(entry, OBJECT_OFFSETOF(HeirTemplate, allocationStructureID))));
    hasNoTemplate.append(jit.branchTest32(CCallHelpers::Zero, Address(instanceGPR, AOT_INSTANCE_PREFIX_OFFSET(newArrayWithContiguousHeader))));
    const Address allocationsUntilReview(entry, OBJECT_OFFSETOF(HeirTemplate, allocationsUntilReview));
    jit.load32(allocationsUntilReview, scratch);
    hasNoTemplate.append(jit.branchTest32(CCallHelpers::Zero, scratch));
    jit.sub32(TrustedImm32(1), scratch);
    jit.store32(scratch, allocationsUntilReview);

    static_assert(sizeOfArrayWithStorage(maxHoleArrayCapacity, propertyRoomOfArray) <= MarkedSpace::largeCutoff);
    jit.urshift32(capacity, TrustedImm32(1), scratch);
    jit.loadPtr(Address(entry, OBJECT_OFFSETOF(HeirTemplate, allocators)), allocator);
    jit.loadPtr(BaseIndex(allocator, scratch, CCallHelpers::TimesEight), allocator);
    hasNoTemplate.append(jit.branchTestPtr(CCallHelpers::Zero, allocator));
    const AssemblyHelpers::FreeListRefill refill = allocateCellWithLateRefill(jit, array, allocator, scratch, hasNoTemplate);

    const GPRReg storage = allocator;
    jit.load32(Address(entry, OBJECT_OFFSETOF(HeirTemplate, propertyRoom)), scratch);
    jit.getEffectiveAddress(BaseIndex(array, scratch, CCallHelpers::TimesOne, sizeof(JSArray)), storage);
    Jump hasNoProperties = jit.branchTest32(CCallHelpers::Zero, scratch);
    static_assert(propertyRoomOfArray == 4 * sizeof(EncodedJSValue));
    for (unsigned i = 0; i < propertyRoomOfArray / sizeof(EncodedJSValue); ++i)
        jit.store64(TrustedImm64(0), Address(array, sizeof(JSArray) + i * sizeof(EncodedJSValue)));
    hasNoProperties.link(&jit);
    jit.store32(given, Address(storage));
    jit.store32(capacity, Address(storage, sizeof(uint32_t)));
    jit.addPtr(TrustedImm32(sizeof(IndexingHeader)), storage);
    jit.storePtr(storage, Address(array, JSObject::butterflyOffset()));
    jit.load64(Address(entry, OBJECT_OFFSETOF(HeirTemplate, hole)), scratch);
    jit.getEffectiveAddress(BaseIndex(storage, capacity, CCallHelpers::TimesEight), capacity);
    const GPRReg end = capacity;
    const GPRReg cursor = storage;
    jit.store64(scratch, Address(cursor));
    jit.addPtr(TrustedImm32(sizeof(EncodedJSValue)), cursor);
    Jump isFilled = jit.branchPtr(CCallHelpers::AboveOrEqual, cursor, end);
    Label fillByPairs = jit.label();
    jit.storePair64(scratch, scratch, cursor, TrustedImm32(0));
    jit.addPtr(TrustedImm32(2 * sizeof(EncodedJSValue)), cursor);
    jit.branchPtr(CCallHelpers::Below, cursor, end).linkTo(fillByPairs, &jit);
    isFilled.link(&jit);
    jit.load64(Address(entry, OBJECT_OFFSETOF(HeirTemplate, header)), scratch);
    jit.store64(scratch, Address(array));
    fenceAfterAllocation(jit);
    jit.move(array, GPRInfo::returnValueGPR);
    jit.returnToCaller();

    isInstance.link(&jit);
    Jump isOfViews = jit.branch32(CCallHelpers::Equal, Address(entry, OBJECT_OFFSETOF(HeirTemplate, numberOfWords)), TrustedImm32(static_cast<int32_t>(HeirTemplate::isOfViews)));
    static_assert(static_cast<int32_t>(HeirTemplate::takesNoArguments) < 0);
    Jump mayBeGivenArguments = jit.branch32(CCallHelpers::GreaterThanOrEqual, Address(entry, OBJECT_OFFSETOF(HeirTemplate, numberOfWords)), TrustedImm32(0));
    hasNoTemplate.append(jit.branch32(CCallHelpers::NotEqual, countGPR, TrustedImm32(1)));
    jit.loadPtr(Address(newTarget, JSFunction::offsetOfExecutableOrRareData()), scratch);
    hasNoTemplate.append(jit.branchTestPtr(CCallHelpers::Zero, scratch, TrustedImm32(JSFunction::rareDataTag)));
    jit.load32(Address(scratch, FunctionRareData::offsetOfInternalFunctionAllocationProfile() + InternalFunctionAllocationProfile::offsetOfStructureID() - JSFunction::rareDataTag), scratch);
    hasNoTemplate.append(jit.branch32(CCallHelpers::NotEqual, scratch, Address(entry, OBJECT_OFFSETOF(HeirTemplate, allocationStructureID))));
    mayBeGivenArguments.link(&jit);
    const GPRReg instance = array;
    const GPRReg position = capacity;
    jit.loadPtr(Address(entry, OBJECT_OFFSETOF(HeirTemplate, allocators)), allocator);
    JumpList isExhausted;
    const AssemblyHelpers::FreeListRefill refillForInstance = allocateCellWithLateRefill(jit, instance, allocator, scratch, isExhausted);
    jit.load32(Address(entry, OBJECT_OFFSETOF(HeirTemplate, numberOfWords)), position);
    jit.and32(TrustedImm32(static_cast<int32_t>(~HeirTemplate::takesNoArguments)), position);
    Label copyWord = jit.label();
    jit.sub32(TrustedImm32(1), position);
    jit.load64(BaseIndex(entry, position, CCallHelpers::TimesEight, OBJECT_OFFSETOF(HeirTemplate, words)), scratch);
    jit.store64(scratch, BaseIndex(instance, position, CCallHelpers::TimesEight));
    jit.branchTest32(CCallHelpers::NonZero, position).linkTo(copyWord, &jit);
    fenceAfterAllocation(jit);
    jit.move(instance, GPRInfo::returnValueGPR);
    jit.returnToCaller();

    emitLateRefill(jit, refillForInstance, isExhausted);
    isExhausted.link(&jit);
    jit.move(TrustedImm32(1), countGPR);
    hasNoTemplate.append(jit.jump());

    isOfViews.link(&jit);
    emitConstructTemplateView(jit, registers, hasNoTemplate);

    emitLateRefill(jit, refill, hasNoTemplate);
    hasNoTemplate.link(&jit);
}

void generateConstructValue(StubAssembler& jit)
{
    const CallRegisters registers = CallRegisters::allocate(jit);
    JumpList isNotClosureOfThisRealm;
    Jump isNotCell = jit.branchIfNotCell(calleeGPR);
    Label hasCell = jit.label();
    loadClosureWordOfThisRealm(jit, calleeGPR, registers, isNotClosureOfThisRealm);
    Jump isCallable = jit.branchTest64(CCallHelpers::Zero, registers.word, TrustedImm64(isNotCallableMask));

    JumpList never;
    jit.and64(TrustedImm64(~isNotCallableMask), registers.word);
    emitEnterClosure(jit, registers, std::nullopt, never);
    never.link(&jit);
    jit.breakpoint();

    isCallable.link(&jit);
    JumpList isNotRemembered;
    isNotRemembered.append(jit.branchTest64(CCallHelpers::Zero, registers.word, TrustedImm64(static_cast<int64_t>(1ULL << ClosureWord::takesNewTargetBit))));
    Address remembered = emitLocateRememberedConstructWord(jit, registers.word, registers.scratch);
    isNotRemembered.append(jit.branch64(CCallHelpers::NotEqual, remembered.withOffset(OBJECT_OFFSETOF(ConstructWordCache::Entry, wordOfCall)), registers.word));
    Jump hasOtherNewTarget = jit.branch64(CCallHelpers::NotEqual, argumentGPR(0), calleeGPR);
    jit.load64(remembered.withOffset(OBJECT_OFFSETOF(ConstructWordCache::Entry, wordOfConstruct)), registers.word);
    jit.move(TrustedImm64(JSValue::ValueUndefined), thisGPR);
    emitEnterClosure(jit, registers, std::nullopt, never);

    hasOtherNewTarget.link(&jit);
    jit.and64(TrustedImm64(static_cast<int64_t>(~(1ULL << ClosureWord::takesNewTargetBit))), registers.word);
    isNotRemembered.link(&jit);
    JumpList isNotPlainFunction;
    emitSpillArgumentsAndPushFrame(jit);
    emitConstructWithPlainFunction(jit, registers.word, isNotPlainFunction);

    isNotClosureOfThisRealm.link(&jit);
    Jump isNotRememberedForwardingFunction = jit.branchPtr(CCallHelpers::NotEqual, calleeGPR, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.functionOfEngineOverCompiledFunction)));
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.compiledFunctionUnderFunctionOfEngine)), calleeGPR);
    jit.jump().linkTo(hasCell, &jit);

    isNotRememberedForwardingFunction.link(&jit);
    if (static_cast<ConstructSyntax>(jit.key().form()) == ConstructSyntax::NewExpression) {
        JumpList isNotNativeClass;
        isNotNativeClass.append(jit.branchIfNotType(calleeGPR, InternalFunctionType));
        isNotNativeClass.append(jit.branch64(CCallHelpers::NotEqual, argumentGPR(0), calleeGPR));
        jit.loadPtr(Address(calleeGPR, InternalFunction::offsetOfNativeFunctionFor(CodeSpecializationKind::CodeForConstruct)), registers.word);
        jit.loadRuntimePointer(Entry::NonConstructorHostFunction, registers.scratch);
        isNotNativeClass.append(jit.branchPtr(CCallHelpers::Equal, registers.word, registers.scratch));
        for (unsigned count = 0; count < numberOfArgumentGPRs; ++count) {
            Jump hasOtherCount = jit.branch32(CCallHelpers::NotEqual, countGPR, TrustedImm32(count + 1));
            jit.move(argumentGPR(0), thisGPR);
            for (unsigned index = 0; index < count; ++index)
                jit.move(argumentGPR(index + 1), argumentGPR(index));
            jit.jumpToStub(callInternalFunction(CodeSpecializationKind::CodeForConstruct, count));
            hasOtherCount.link(&jit);
        }
        isNotNativeClass.link(&jit);
    } else
        emitConstructTemplateSubclass(jit, registers);
    isNotCell.link(&jit);
    emitSpillArgumentsAndPushFrame(jit);
    isNotPlainFunction.link(&jit);
    emitConstructByOperation(jit, static_cast<ConstructSyntax>(jit.key().form()));
}

static void emitEngineCallFrame(StubAssembler& jit, GPRReg count, GPRReg frame, GPRReg word, JumpList& doesNotFitOnStack)
{
    emitAlignedSizeOfWords(jit, count, CallFrame::headerSizeInRegisters - CallerFrameAndPC::sizeInRegisters + 1, frame);
    jit.subPtr(sp, frame, frame);
    doesNotFitOnStack.append(jit.branchPtr(CCallHelpers::Above, softStackLimit(), frame));
    doesNotFitOnStack.append(jit.branchPtr(CCallHelpers::Above, frame, fp));
    jit.move(frame, sp);
    jit.store64(calleeGPR, outgoingFrameSlot(CallFrameSlot::callee));
    jit.add32(TrustedImm32(1), count, frame);
#if CPU(ARM64)
    static_assert(static_cast<int>(CallFrameSlot::thisArgument) == static_cast<int>(CallFrameSlot::argumentCountIncludingThis) + 1);
    jit.storePair64(frame, thisGPR, sp, TrustedImm32(outgoingFrameSlot(CallFrameSlot::argumentCountIncludingThis).offset));
#else
    jit.store64(frame, outgoingFrameSlot(CallFrameSlot::argumentCountIncludingThis));
    jit.store64(thisGPR, outgoingFrameSlot(CallFrameSlot::thisArgument));
#endif
    jit.addPtr(TrustedImm32(outgoingFrameSlot(CallFrameSlot::thisArgument, sizeof(Register)).offset), sp, frame);
    Jump none = jit.branchTest32(CCallHelpers::Zero, count);
    jit.zeroExtend32ToWord(count, count);
    emitCopyFromLastWord(jit, Address(fp, static_cast<int32_t>(offsetOfStackWordsFromFrame)), Address(frame), count, word);
    none.link(&jit);
}

static void emitStoreCodeOwner(StubAssembler& jit, GPRReg scratch)
{
    static_assert(sizeof(Register) == sizeOfStackWord && numberOfArgumentGPRs >= 2);
    static_assert(offsetOfStackWordFromFrame(0) == static_cast<ptrdiff_t>(CallFrameSlot::codeBlock) * sizeOfStackWord && offsetOfStackWordFromFrame(1) == static_cast<ptrdiff_t>(CallFrameSlot::callee) * sizeOfStackWord);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(globalObject)), scratch);
    jit.storePtr(scratch, CCallHelpers::addressFor(CallFrameSlot::codeBlock));
    jit.store64(TrustedImm32(0), CCallHelpers::addressFor(CallFrameSlot::callee));
}

static void emitReplaceAdapterFrame(StubAssembler& jit, GPRReg target, Label returnSite, Label callsTarget)
{
    const GPRReg adapter = jit.clobberRegister(StubRegister::A1);
    const GPRReg destination = jit.clobberRegister(StubRegister::A3);
    const GPRReg index = jit.clobberRegister(StubRegister::T10);
    const GPRReg word = jit.clobberRegister(StubRegister::T9);
    ASSERT(noOverlap(adapter, destination, index, word, target, BaselineJITRegisters::Call::calleeGPR, BaselineJITRegisters::Call::callLinkInfoGPR));

    jit.move(fp, adapter);
    Label nextFrame = jit.label();
    const HeldReturnAddress returnAddress = HeldReturnAddress::loadLosingLinkRegister(jit, adapter, word);
    jit.loadPtr(Address(adapter, CallFrame::callerFrameOffset()), adapter);
    returnAddress.branch(jit, CCallHelpers::Equal, StubFrameKind::ArgumentList).linkTo(nextFrame, &jit);
    returnAddress.branch(jit, CCallHelpers::NotEqual, StubFrameKind::Adapter).linkTo(callsTarget, &jit);
    jit.loadLabelAddress(returnSite, word);
#if CPU(ARM64)
    jit.loadPtr(Address(adapter, CallFrame::returnPCOffset()), CCallHelpers::linkRegister);
    jit.branchPtr(CCallHelpers::NotEqual, word, CCallHelpers::linkRegister).linkTo(callsTarget, &jit);
#else
    jit.branchPtr(CCallHelpers::NotEqual, word, Address(adapter, CallFrame::returnPCOffset())).linkTo(callsTarget, &jit);
#endif

    jit.loadPtr(Address(adapter, CallFrame::callerFrameOffset()), fp);
    emitStoreCodeOwner(jit, word);
    jit.load32(Address(adapter, static_cast<int>(CallFrameSlot::argumentCountIncludingThis) * static_cast<int>(sizeof(Register))), destination);
    emitAlignedSizeOfWords(jit, destination, CallFrame::headerSizeInRegisters, destination);
    jit.addPtr(adapter, destination);
    jit.load32(outgoingFrameSlot(CallFrameSlot::argumentCountIncludingThis), index);
    emitAlignedSizeOfWords(jit, index, CallFrame::headerSizeInRegisters - CallerFrameAndPC::sizeInRegisters, index);
    jit.subPtr(index, destination);
    jit.urshift32(TrustedImm32(3), index);
    emitRestoreAdapterCallerRegisters(jit, adapter);
    const GPRReg source = adapter;
    jit.move(sp, source);
    emitCopyFromLastWord(jit, Address(source), Address(destination), index, word);
    jit.move(destination, sp);
#if CPU(X86_64)
    jit.loadPtr(returnAddressOfStubWithoutSignature(StubFrameKind::EngineCallee), word);
    jit.push(word);
#endif
    jit.farJump(target, JSEntryPtrTag);
}

void generateCallEngineCallee(StubAssembler& jit)
{
    static_assert(BaselineJITRegisters::Call::calleeGPR == gprOf(StubRegister::R0) && BaselineJITRegisters::Call::callLinkInfoGPR == gprOf(StubRegister::A2));
    const GPRReg count = jit.clobberOperand(0);
    const GPRReg frame = jit.allocateScratch(StubRegister::T11);
    const GPRReg word = jit.allocateScratch(StubRegister::T13);
    JumpList doesNotFitOnStack;

    JumpList mayBeCallable;
    mayBeCallable.append(jit.branchIfNotCell(calleeGPR));
    static_assert(CompiledClosureType == JSFunctionType + 1 && InternalFunctionType == JSFunctionType + 2);
    jit.load8(Address(calleeGPR, JSCell::typeInfoTypeOffset()), word);
    jit.sub32(TrustedImm32(JSFunctionType), word);
    mayBeCallable.append(jit.branch32(CCallHelpers::BelowOrEqual, word, TrustedImm32(InternalFunctionType - JSFunctionType)));
    Jump hasNoCallData = jit.branchTest8(CCallHelpers::Zero, Address(calleeGPR, JSCell::typeInfoFlagsOffset()), TrustedImm32(OverridesGetCallData));
    mayBeCallable.append(jit.branchIfNotType(calleeGPR, ProxyObjectType));
    mayBeCallable.append(jit.branchTest8(CCallHelpers::NonZero, Address(calleeGPR, JSCell::typeInfoFlagsOffset()), TrustedImm32(ImplementsDefaultHasInstance)));
    hasNoCallData.link(&jit);
    jit.callOperationAndReturn(Entry::operationAOTThrowUnlessCallable, { .returns = OperationCall::Returns::Void, .secondArgumentIn = calleeGPR });
    mayBeCallable.link(&jit);

    jit.bindEntry(callEngineFunction());
    emitSpillArgumentsAndPushFrame(jit);
#if CPU(X86_64)
    for (size_t index = 0; index < EngineCalleeFrame::savedRegisters.size(); ++index) {
        RELEASE_ASSERT(EngineCalleeFrame::savedRegisters[index].offset == -static_cast<ptrdiff_t>((index + 1) * sizeof(CPURegister)));
        jit.push(EngineCalleeFrame::savedRegisters[index].reg);
    }
#else
    static_assert(!EngineCalleeFrame::saveAreaSize);
#endif
    emitEngineCallFrame(jit, count, frame, word, doesNotFitOnStack);
#if CPU(X86_64)
    jit.emitMaterializeTagCheckRegisters();
#endif
    const GPRReg calleeOfTrampoline = jit.reuseScratch(StubRegister::R0);
    const GPRReg callLinkInfo = jit.allocateScratch(StubRegister::A2);
    if (jit.options().checksProofs) {
        jit.addPtr(TrustedImm32(-static_cast<int32_t>(sizeof(CallerFrameAndPC))), sp, frame);
#if CPU(ARM64)
        constexpr std::array readBehindCall { calleeGPR, CCallHelpers::linkRegister };
#else
        constexpr std::array readBehindCall { calleeGPR };
#endif
        jit.preserving(std::span<const GPRReg> { readBehindCall }, [&] {
            jit.move(frame, jit.clobberRegister(StubRegister::A1));
            jit.move(instanceGPR, jit.clobberRegister(StubRegister::A0));
            jit.move(TrustedImm32(static_cast<int32_t>(PoisonedCell::isFrameLaidForCalleeOfEngine)), callLinkInfo);
            jit.callOperation(Entry::operationAOTPoisonCell, jit.reuseScratch(StubRegister::Operation));
        });
    }
    JumpList needsTrampoline;
    needsTrampoline.append(jit.branchIfNotType(calleeGPR, JSFunctionType));
    jit.loadPtr(Address(calleeGPR, JSFunction::offsetOfExecutableOrRareData()), word);
    needsTrampoline.append(jit.branchTestPtr(CCallHelpers::NonZero, word, TrustedImm32(JSFunction::rareDataTag)));
    needsTrampoline.append(jit.branchIfNotType(word, FunctionExecutableType));
    jit.loadPtr(Address(word, ExecutableBase::offsetOfJITCodeWithArityCheckFor(CodeSpecializationKind::CodeForCall)), frame);
    needsTrampoline.append(jit.branchTestPtr(CCallHelpers::Zero, frame));
    jit.loadPtr(Address(word, FunctionExecutable::offsetOfCodeBlockForCall()), word);
    jit.storePtr(word, outgoingFrameSlot(CallFrameSlot::codeBlock));
    Label hasTarget = jit.label();
    JumpList mayReplaceAdapterFrame;
#if CPU(ARM64)
    const HeldReturnAddress returnAddress = HeldReturnAddress::inLinkRegister();
#else
    const HeldReturnAddress returnAddress = HeldReturnAddress::loadLosingLinkRegister(jit, fp, word);
#endif
    mayReplaceAdapterFrame.append(returnAddress.branch(jit, CCallHelpers::Equal, StubFrameKind::Adapter));
    mayReplaceAdapterFrame.append(returnAddress.branch(jit, CCallHelpers::Equal, StubFrameKind::ArgumentList));
    Label callsTarget = jit.label();
    jit.call(frame, JSEntryPtrTag);
    Label returnSite = jit.bindReturnLabel(StubFrameKind::EngineCallee);
    jit.addOutOfLinePart([=](StubAssembler& jit) {
        needsTrampoline.link(&jit);
        emitStoreCodeOwner(jit, word);
        jit.move(calleeGPR, calleeOfTrampoline);
        jit.loadRuntimePointer(Entry::CallLinkInfoForCall, callLinkInfo);
        jit.loadRuntimePointer(Entry::VirtualCallTrampoline, frame);
        jit.jump().linkTo(hasTarget, &jit);

        mayReplaceAdapterFrame.link(&jit);
        emitReplaceAdapterFrame(jit, frame, returnSite, callsTarget);
    });
    for (const AdapterFrame::SavedRegister& saved : EngineCalleeFrame::savedRegisters)
        jit.loadPtr(Address(fp, static_cast<int32_t>(saved.offset)), saved.reg);
    jit.emitFunctionEpilogue();
    emitDropSpilledArgumentRegisters(jit);
    jit.returnToCaller();

    doesNotFitOnStack.link(&jit);
    jit.emitFunctionEpilogue();
    emitDropSpilledArgumentRegisters(jit);
    emitThrowStackOverflow(jit);
}

void generateResolveCallValue(StubAssembler& jit)
{
    const unsigned count = jit.key().count();
    const bool passesStackWords = count > numberOfArgumentGPRs;
    const GPRReg word = jit.result();
    const GPRReg scratch = jit.allocateScratch(StubRegister::T13);
    JumpList isResolvedAtEachCall;
    isResolvedAtEachCall.append(jit.branchIfNotCell(calleeGPR));
    jit.load32(Address(calleeGPR, JSCell::structureIDOffset()), word);
    auto [isSlim, isNeither] = branchIfNotPlainClosureHeader(jit, word, scratch);
    jit.loadPtr(Address(calleeGPR, offsetOfClosureEntry), word);
    Jump hasWord = jit.jump();
    isSlim.link(&jit);
    jit.loadPtr(Address(calleeGPR, offsetOfSlimClosureWord), word);
    hasWord.link(&jit);
    isResolvedAtEachCall.append(branchIfWordRefusesCount(jit, word, std::min(count, numberOfArgumentGPRs), scratch));
    isResolvedAtEachCall.append(jit.branchPtr(CCallHelpers::Below, CCallHelpers::stackPointerRegister, StubAssembler::trapAwareSoftStackLimitWord()));
    toCodeAddress(jit, word, scratch, StackIsTested::Yes);
    jit.returnToCaller();

    if (passesStackWords) {
        isNeither.link(&jit);
        isResolvedAtEachCall.link(&jit);
        jit.returnStubAddress(callValueWithCount());
        return;
    }

    isNeither.link(&jit);
    Jump isNoHostFunction = jit.branch32(CCallHelpers::NotEqual, word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.hostFunctionStructureID)));
    jit.returnStubAddress(callHostFunction(count));

    isNoHostFunction.link(&jit);
    isResolvedAtEachCall.append(jit.branchIfNotType(calleeGPR, JSFunctionType));
    loadStructure(jit, calleeGPR, word);
    jit.loadPtr(Address(word, Structure::classInfoOffset()), word);
    isResolvedAtEachCall.append(jit.branchPtr(CCallHelpers::Equal, word, Address(instanceGPR, AOT_INSTANCE_OFFSET(realm.boundFunctionClassInfo))));
    for (Entry classInfo : { Entry::BooleanConstructorClassInfo, Entry::NumberConstructorClassInfo, Entry::StringConstructorClassInfo }) {
        jit.loadRuntimePointer(classInfo, scratch);
        Jump isAnotherClass = jit.branchPtr(CCallHelpers::NotEqual, word, scratch);
        jit.returnStubAddress(callInternalFunction(CodeSpecializationKind::CodeForCall, count));
        isAnotherClass.link(&jit);
    }
    if (jit.options().imageHasWebAssembly) {
        jit.loadRuntimePointer(Entry::WebAssemblyFunctionClassInfo, scratch);
        isResolvedAtEachCall.append(jit.branchPtr(CCallHelpers::Equal, word, scratch));
    }
    jit.loadPtr(Address(calleeGPR, JSFunction::offsetOfExecutableOrRareData()), word);
    isResolvedAtEachCall.append(jit.branchTestPtr(CCallHelpers::NonZero, word, TrustedImm32(JSFunction::rareDataTag)));
    Jump isNative = jit.branchIfType(word, NativeExecutableType);
    jit.returnStubAddress(callValueFunctionOfEngine(count));

    isNative.link(&jit);
    jit.returnStubAddress(callHostFunction(count));

    isResolvedAtEachCall.link(&jit);
    jit.returnStubAddress(callValue(count));
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
