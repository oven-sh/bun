/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStubsCoroutines.h"

#if ENABLE(AOT)

#include "AOTConvention.h"
#include "AOTCoroutineWords.h"
#include "AOTInstance.h"
#include "AOTSavedCodeAddresses.h"
#include "AOTSavedFrame.h"
#include "CallFrame.h"
#include "FunctionRareData.h"
#include "InternalFunctionAllocationProfile.h"
#include "JSAsyncGenerator.h"
#include "JSCJSValueInlines.h"
#include "JSFunction.h"
#include "JSGlobalObject.h"
#include "StackAlignment.h"

namespace JSC { namespace AOT {

using AsyncGeneratorField = JSAsyncGenerator::Field;

static constexpr int32_t bodyMayContinue = 1;
static constexpr int32_t consumerMayContinue = 64;
static constexpr int32_t consumerIsAsyncGenerator = 2;
static_assert(bodyMayContinue == SavedFrame::isEnteredByJobLoopFlag);

struct StepFrame {
    static constexpr int32_t offsetOfProducer = asyncGeneratorSlotInStubFrame * static_cast<int32_t>(sizeof(void*));
    static constexpr int32_t offsetOfConsumer = offsetOfProducer - 8;
    static constexpr int32_t offsetOfSiteWord = offsetOfConsumer - 8;
    static constexpr int32_t offsetOfDriver = offsetOfSiteWord - 8;
    static constexpr unsigned size = 32;
};
static_assert(StepFrame::offsetOfConsumer == consumerSlotInStubFrame * static_cast<int32_t>(sizeof(void*)) && StepFrame::offsetOfDriver == driverSlotInStubFrame * static_cast<int32_t>(sizeof(void*)));
static_assert(StepFrame::offsetOfSiteWord == siteWordSlotInStubFrame * static_cast<int32_t>(sizeof(void*)));
static_assert(StepFrame::offsetOfProducer == -8 && -StepFrame::offsetOfDriver == static_cast<int32_t>(StepFrame::size) && !(StepFrame::size % stackAlignmentBytes()));

static constexpr int32_t stateOf(JSAsyncGenerator::AsyncGeneratorSuspendReason reason) { return (1 << JSAsyncGenerator::reasonShift) | static_cast<int32_t>(reason); }
static constexpr int32_t suspendedAtYield = stateOf(JSAsyncGenerator::AsyncGeneratorSuspendReason::Yield);
static constexpr int32_t hasYieldedWithoutAwait = stateOf(JSAsyncGenerator::AsyncGeneratorSuspendReason::YieldNoAwait);
static_assert(!static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Init));

static constexpr const AwaitCondition& noJobIsQueued = awaitConditionsOnState[1];
static_assert(noJobIsQueued.word.base == AwaitConditionBase::MicrotaskQueue && noJobIsQueued.test == AwaitConditionTest::EqualsOther);

static Address fieldOf(GPRReg generator, AsyncGeneratorField field) { return Address(generator, JSAsyncGenerator::offsetOfInternalField(static_cast<unsigned>(field))); }
static TrustedImm64 boxedInt32(int32_t number) { return TrustedImm64(JSValue::encode(jsNumber(number))); }

static Jump branchIfRealmWatchpointSetIsNotWatched(StubAssembler& jit, ptrdiff_t offsetInGlobalObject, GPRReg scratch)
{
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(globalObject)), scratch);
    return branchIfWatchpointSetIsNotWatched(jit, Address(scratch, static_cast<int32_t>(offsetInGlobalObject)), scratch);
}

StubSignature signatureOfStepAsyncGenerator(StubKey) { return signatureWithResumeMode({ gprOf(StubRegister::A0), gprOf(StubRegister::A1), gprOf(StubRegister::A2), gprOf(StubRegister::T13), gprOf(StubRegister::T9) }); }

StubSignature signatureOfRunAsyncGeneratorStep(StubKey)
{
    return signatureWithResumeMode({ gprOf(StubRegister::A0), gprOf(StubRegister::A1), gprOf(StubRegister::A2), gprOf(StubRegister::A3), gprOf(StubRegister::T13), gprOf(StubRegister::T9) });
}

StubSignature signatureOfStepAsyncIteratorInEngine(StubKey)
{
    return signatureWithResumeMode({ gprOf(StubRegister::A0), gprOf(StubRegister::A1), gprOf(StubRegister::A2), gprOf(StubRegister::T13), gprOf(StubRegister::T9) });
}

void generateStepAsyncGenerator(StubAssembler& jit)
{
    using ResumeModeOfRequest = JSAsyncGenerator::AsyncGeneratorResumeMode;
    const auto consumerKind = static_cast<StepConsumer>(jit.key().form());
    const GPRReg iterator = jit.operand(0);
    const GPRReg driver = jit.clobberOperand(1);
    const GPRReg value = jit.clobberOperand(2);
    const GPRReg consumer = jit.clobberOperand(3);
    const GPRReg siteWord = jit.operand(4);
    const GPRReg saved = jit.allocateScratch(StubRegister::A3);
    const GPRReg word = jit.allocateScratch(StubRegister::A4);
    const GPRReg other = jit.allocateScratch(StubRegister::A5);
    RELEASE_ASSERT(noOverlap(iterator, driver, value, siteWord, saved, word, other, consumer, instanceGPR));

    JumpList mayNotContinue;
    if (consumerKind == StepConsumer::AsyncGenerator)
        jit.or32(TrustedImm32(consumerIsAsyncGenerator), consumer);
    emitBranchUnlessFrameMayContinue(jit, { InvalidGPRReg, InvalidGPRReg, word, other }, mayNotContinue);
    jit.or32(TrustedImm32(bodyMayContinue | consumerMayContinue), consumer);
    mayNotContinue.link(&jit);

    JumpList stepsInEngine;
    Jump goesByDriver = jit.branchTest32(CCallHelpers::Zero, consumer, TrustedImm32(consumerOfStepAwaitsCall));
    Jump keepsNoAsyncContext = emitBranchIfTracksNoAsyncContext(jit, word);
    jit.and32(TrustedImm32(~bodyMayContinue), consumer);
    keepsNoAsyncContext.link(&jit);
    goesByDriver.link(&jit);
    std::optional<AssemblyHelpers::FreeListRefill> refill;
    JumpList isNotAllocatedHere;
    if (consumerKind == StepConsumer::AsyncFunction) {
        Jump hasNoSavedFrame = emitBranchOnReturnAddressOfFrameRecord(jit, CCallHelpers::NotEqual, fp, StubFrameKind::SavedFrameAdapter, word);
        jit.loadPtr(Address(fp), word);
        jit.loadPtr(Address(word, static_cast<int>(CallFrameSlot::callee) * static_cast<int>(sizeof(Register))), driver);
        Jump hasDriver = jit.jump();

        hasNoSavedFrame.link(&jit);
        Jump hasNoResumptionRight = jit.branchTest32(CCallHelpers::Zero, consumer, TrustedImm32(consumerMayContinue));
        jit.and32(TrustedImm32(~(bodyMayContinue | consumerMayContinue)), consumer);
        jit.orPtr(TrustedImm32(mustSuspendAtNextAwaitBit), fp, word);
        jit.storePtr(word, Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.resumableFrame)));
        hasNoResumptionRight.link(&jit);
        refill = emitAllocateSavedFrame(jit, CoroutineKind::AsyncFunction, siteWord, { driver, saved, word, other }, isNotAllocatedHere);
        jit.or32(TrustedImm32(consumerOfStepHasNewSavedFrame), consumer);
        hasDriver.link(&jit);
    }

    stepsInEngine.append(jit.branchIfNotType(iterator, JSAsyncGeneratorType));
    Jump isSent = jit.branchIfNotEmpty(value);
    jit.move(TrustedImm64(JSValue::ValueUndefined), value);
    isSent.link(&jit);
    jit.load32(fieldOf(iterator, AsyncGeneratorField::State), word);
    Jump isSuspendedAtStart = jit.branchTest32(CCallHelpers::Zero, word);
    stepsInEngine.append(jit.branch32(CCallHelpers::NotEqual, word, TrustedImm32(suspendedAtYield)));
    auto emitLoadBytesOfAwaitingFrames = [word](StubAssembler& jit) {
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(vm)), word);
        jit.loadPtr(Address(word, VM::topEntryFrameOffset()), word);
        jit.subPtr(fp, word);
    };
    Jump takesMuchStack;
    if (consumerKind == StepConsumer::AsyncGenerator) {
        // A chain of generators that await each other goes as deep behind a yield as at its start.
        isSuspendedAtStart.link(&jit);
        emitLoadBytesOfAwaitingFrames(jit);
        takesMuchStack = jit.branch64(CCallHelpers::Above, word, TrustedImm32(maxBytesOfAwaitingFrames));
    }
    Label entersBody = jit.label();
    jit.addOutOfLinePart([=](StubAssembler& jit) {
        if (consumerKind == StepConsumer::AsyncGenerator)
            takesMuchStack.link(&jit);
        else {
            isSuspendedAtStart.link(&jit);
            emitLoadBytesOfAwaitingFrames(jit);
            jit.branch64(CCallHelpers::BelowOrEqual, word, TrustedImm32(maxBytesOfAwaitingFrames)).linkTo(entersBody, &jit);
        }
        jit.and32(TrustedImm32(~bodyMayContinue), consumer);
        jit.jump().linkTo(entersBody, &jit);
    });
    stepsInEngine.append(jit.branch32(CCallHelpers::NotEqual, fieldOf(iterator, AsyncGeneratorField::ResumeMode), TrustedImm32(static_cast<int32_t>(ResumeModeOfRequest::Empty))));
    jit.load64(fieldOf(iterator, AsyncGeneratorField::Next), saved);
    stepsInEngine.append(jit.branchIfNotCell(saved));
    jit.load32(Address(saved, JSCell::structureIDOffset()), word);
    stepsInEngine.append(jit.branch32(CCallHelpers::NotEqual, word, Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.savedFrameHeader))));
    stepsInEngine.append(branchIfBarrierIsNeeded(jit, iterator, word));
    stepsInEngine.append(branchIfRealmWatchpointSetIsNotWatched(jit, OBJECT_OFFSETOF(JSGlobalObject, m_promiseSpeciesWatchpointSet), other));

    jit.store64(value, fieldOf(iterator, AsyncGeneratorField::ResumeValue));
    jit.store64(boxedInt32(static_cast<int32_t>(ResumeModeOfRequest::Normal)), fieldOf(iterator, AsyncGeneratorField::ResumeMode));
    jit.store64(driver, fieldOf(iterator, AsyncGeneratorField::ResumePromise));
    jit.store64(boxedInt32(static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Executing)), fieldOf(iterator, AsyncGeneratorField::State));
    checkStubOperands(runAsyncGeneratorStep(), { iterator, driver, value, saved, consumer, siteWord });
    jit.jumpToStub(runAsyncGeneratorStep());

    stepsInEngine.link(&jit);
    Label entersEngine = jit.label();
    checkStubOperands(stepAsyncIteratorInEngine(), { iterator, driver, value, consumer, siteWord });
    jit.jumpToStub(stepAsyncIteratorInEngine());

    if (refill) {
        emitLateRefill(jit, *refill, isNotAllocatedHere);
        isNotAllocatedHere.link(&jit);
        jit.or32(TrustedImm32(consumerOfStepNeedsSavedFrame), consumer);
        if constexpr (SavedFrame::preservedRegister != InvalidGPRReg)
            jit.move(SavedFrame::preservedRegister, driver);
        else
            jit.move(TrustedImm32(0), driver);
        jit.jump().linkTo(entersEngine, &jit);
    }
}

static void emitFinishOnlyRequest(StubAssembler& jit, GPRReg generator, int32_t state, GPRReg scratch)
{
    jit.move(TrustedImm64(JSValue::ValueUndefined), scratch);
    jit.store64(boxedInt32(static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorResumeMode::Empty)), fieldOf(generator, AsyncGeneratorField::ResumeMode));
    jit.store64(scratch, fieldOf(generator, AsyncGeneratorField::ResumeValue));
    jit.store64(scratch, fieldOf(generator, AsyncGeneratorField::ResumePromise));
    jit.store64(boxedInt32(state), fieldOf(generator, AsyncGeneratorField::State));
}

static void emitFinishOnlyRequestAtYield(StubAssembler& jit, GPRReg generator, GPRReg scratch) { emitFinishOnlyRequest(jit, generator, suspendedAtYield, scratch); }

static void emitBranchUnlessOnlyRequestSettles(StubAssembler& jit, GPRReg generator, GPRReg word, GPRReg other, JumpList& otherwise)
{
    emitBranchUnlessHolds(jit, noJobIsQueued, { InvalidGPRReg, InvalidGPRReg, word, other }, otherwise);
    otherwise.append(jit.branch64(CCallHelpers::NotEqual, fieldOf(generator, AsyncGeneratorField::Queue), TrustedImm64(JSValue::ValueNull)));
    otherwise.append(branchIfRealmWatchpointSetIsNotWatched(jit, OBJECT_OFFSETOF(JSGlobalObject, m_promiseThenWatchpointSet), other));
}

static Jump branchIfBodyHasReturned(StubAssembler& jit, GPRReg generator)
{
    return jit.branch32(CCallHelpers::Equal, fieldOf(generator, AsyncGeneratorField::State), TrustedImm32(static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Executing)));
}

static void emitBranchUnlessYieldEndsStep(StubAssembler& jit, GPRReg generator, GPRReg yielded, GPRReg word, GPRReg other, JumpList& otherwise)
{
    jit.load32(fieldOf(generator, AsyncGeneratorField::State), word);
    Jump needsNoAwait = jit.branch32(CCallHelpers::Equal, word, TrustedImm32(hasYieldedWithoutAwait));
    otherwise.append(jit.branch32(CCallHelpers::NotEqual, word, TrustedImm32(suspendedAtYield)));
    emitBranchIfMayBeThenable(jit, yielded, word, other, otherwise);
    needsNoAwait.link(&jit);
    emitBranchUnlessOnlyRequestSettles(jit, generator, word, other, otherwise);
}

static void emitPushStepFrame(StubAssembler& jit, GPRReg producer, GPRReg consumer, GPRReg siteWord, GPRReg driver)
{
    static_assert(StepFrame::offsetOfProducer == StepFrame::offsetOfConsumer + 8 && StepFrame::offsetOfSiteWord == StepFrame::offsetOfDriver + 8);
    jit.emitFunctionPrologue();
    jit.subPtr(TrustedImm32(StepFrame::size), sp);
    jit.storePair64(consumer, producer, fp, TrustedImm32(StepFrame::offsetOfConsumer));
    jit.storePair64(driver, siteWord, fp, TrustedImm32(StepFrame::offsetOfDriver));
}

static void emitGiveBackRightToContinue(StubAssembler& jit, GPRReg consumer, GPRReg stored)
{
    jit.move(TrustedImm32(0), stored);
    Jump mayNotContinue = jit.branchTest32(CCallHelpers::Zero, consumer, TrustedImm32(consumerMayContinue));
    Jump mustSuspendAtAwaits = jit.branchTest8(CCallHelpers::NonZero, Address(instanceGPR, AOT_INSTANCE_OFFSET(awaitMustSuspend)));
    jit.loadPtr(Address(fp), stored);
    mustSuspendAtAwaits.link(&jit);
    jit.storePtr(stored, Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.resumableFrame)));
    mayNotContinue.link(&jit);
}

static void emitNoteAwaitPassedOnStack(StubAssembler& jit, GPRReg consumer, GPRReg scratch)
{
    Jump isAsyncFunction = jit.branchTest32(CCallHelpers::Zero, consumer, TrustedImm32(consumerIsAsyncGenerator));
    jit.load64(Address(fp, StepFrame::offsetOfDriver), scratch);
    jit.load64(fieldOf(scratch, AsyncGeneratorField::Next), scratch);
    jit.store8(TrustedImm32(SavedFrame::hasPassedAwaitOnStackFlag), Address(scratch, SavedFrame::offsetOfFlags()));
    isAsyncFunction.link(&jit);
}

void generateRunAsyncGeneratorStep(StubAssembler& jit)
{
    const GPRReg firstOperand = jit.clobberOperand(0);
    const GPRReg secondOperand = jit.clobberOperand(1);
    const GPRReg sent = jit.clobberOperand(2);
    const GPRReg saved = jit.clobberOperand(3);
    const GPRReg consumer = jit.clobberOperand(4);
    const GPRReg siteWord = jit.clobberOperand(5);
    const GPRReg word = jit.allocateScratch(StubRegister::A4);
    const GPRReg other = jit.allocateScratch(StubRegister::A5);
    const GPRReg result = jit.result();
    const GPRReg status = jit.secondResult();
    const GPRReg generator = secondOperand;
    RELEASE_ASSERT(firstOperand == operationArgumentGPR(0) && generator == operationArgumentGPR(1) && sent == operationArgumentGPR(2) && saved == operationArgumentGPR(3));
    RELEASE_ASSERT(noOverlap(firstOperand, secondOperand, sent, saved, consumer, siteWord, word, other, instanceGPR));
    RELEASE_ASSERT(noOverlap(result, generator, sent, saved, consumer, siteWord, word, other) && status == siteWord);

    jit.and32(TrustedImm32(bodyMayContinue), consumer, word);
    jit.or32(TrustedImm32(SavedFrame::isSuspendedAtYieldFlag), word);
    jit.store8(word, Address(saved, SavedFrame::offsetOfFlags()));
    emitPushStepFrame(jit, firstOperand, consumer, siteWord, secondOperand);
    jit.move(saved, firstOperand);
    jit.move(TrustedImm32(static_cast<int32_t>(ResumeMode::Next)), secondOperand);
    checkStubOperands(restoreSavedFrameToStack(), { firstOperand, secondOperand, sent });
    jit.callStub(restoreSavedFrameToStack());
    jit.bindReturnLabel(StubFrameKind::AsyncGeneratorBody);

    JumpList suspendsConsumer;
    JumpList finishesInEngine;
    JumpList needsOperation;
    jit.loadPair64(fp, TrustedImm32(StepFrame::offsetOfConsumer), consumer, generator);
    emitGiveBackRightToContinue(jit, consumer, word);
    Jump isNotCell = jit.branchIfNotCell(result);
    Jump isNotSentinel = jit.branchIfNotType(result, SentinelType);
    suspendsConsumer.append(jit.branchTest32(CCallHelpers::Zero, consumer, TrustedImm32(consumerOfStepAwaitsCall)));
    jit.load64(Address(fp, StepFrame::offsetOfDriver), word);
    Jump isFrameOfFunction = jit.branchTest32(CCallHelpers::Zero, consumer, TrustedImm32(consumerIsAsyncGenerator));
    jit.load64(fieldOf(word, AsyncGeneratorField::Next), word);
    isFrameOfFunction.link(&jit);
    jit.load8(Address(word, SavedFrame::offsetOfFlags()), other);
    jit.or32(TrustedImm32(SavedFrame::goesOnInContextOfItsAwaitFlag), other);
    jit.store8(other, Address(word, SavedFrame::offsetOfFlags()));
    Jump hasAwaitedWhileNothingWasTracked = jit.branchTest32(CCallHelpers::NonZero, consumer, TrustedImm32(consumerOfStepHasAwaited));
    Jump tracksNone = emitBranchIfTracksNoAsyncContext(jit, other);
    emitLoadCurrentAsyncContext(jit, other);
    Jump hasContext = jit.jump();
    hasAwaitedWhileNothingWasTracked.link(&jit);
    tracksNone.link(&jit);
    jit.move(TrustedImm64(JSValue::ValueUndefined), other);
    hasContext.link(&jit);
    jit.store64(other, Address(word, SavedFrame::offsetOfAsyncContext()));
    suspendsConsumer.append(jit.jump());
    isNotSentinel.link(&jit);
    isNotCell.link(&jit);

    finishesInEngine.append(jit.branchTestPtr(CCallHelpers::Zero, word));
    Jump hasReturned = branchIfBodyHasReturned(jit, generator);
    emitBranchUnlessYieldEndsStep(jit, generator, result, word, other, finishesInEngine);
    emitFinishOnlyRequestAtYield(jit, generator, word);
    emitNoteAwaitPassedOnStack(jit, consumer, word);
    jit.move(TrustedImm32(static_cast<int32_t>(AsyncGeneratorStepStatus::Yielded)), status);
    jit.emitFunctionEpilogue();
    emitSiteContinuationNote(jit);
    jit.returnToCaller();

    hasReturned.link(&jit);
    finishesInEngine.append(jit.branchTest32(CCallHelpers::NonZero, consumer, TrustedImm32(consumerOfStepAwaitsCall)));
    emitBranchUnlessOnlyRequestSettles(jit, generator, word, other, finishesInEngine);
    emitFinishOnlyRequest(jit, generator, static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Completed), word);
    emitNoteAwaitPassedOnStack(jit, consumer, word);
    jit.move(TrustedImm32(static_cast<int32_t>(AsyncGeneratorStepStatus::Completed)), status);
    jit.emitFunctionEpilogue();
    emitSiteContinuationNote(jit);
    jit.returnToCaller();

    finishesInEngine.link(&jit);
    needsOperation.append(jit.branchTest32(CCallHelpers::NonZero, consumer, TrustedImm32(consumerOfStepAwaitsCall)));
    emitAwaitYieldedValue(jit, { generator, result, word, other }, { sent, saved, word, other }, needsOperation);
    suspendsConsumer.append(jit.jump());

    needsOperation.link(&jit);
    jit.move(result, operationArgumentGPR(2));
    jit.and32(TrustedImm32(consumerMayContinue), consumer, operationArgumentGPR(3));
    jit.move(instanceGPR, operationArgumentGPR(0));
    jit.callOperation(Entry::operationAOTFinishAsyncIteratorStep, jit.reuseScratch(StubRegister::Operation));

    Label afterOperation = jit.label();
    Jump hasThrown = jit.branchTestPtr(CCallHelpers::NonZero, GPRInfo::returnValueGPR2);
    jit.load32(Address(fp, StepFrame::offsetOfConsumer), consumer);
    emitGiveBackRightToContinue(jit, consumer, word);
    jit.load32(Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.stepStatus)), status);
    static_assert(!static_cast<int32_t>(AsyncGeneratorStepStatus::Result));
    suspendsConsumer.append(jit.branchTest32(CCallHelpers::Zero, status));
    emitNoteAwaitPassedOnStack(jit, consumer, word);
    jit.emitFunctionEpilogue();
    emitSiteContinuationNote(jit);
    jit.returnToCaller();

    suspendsConsumer.link(&jit);
    jit.loadPair64(fp, TrustedImm32(StepFrame::offsetOfDriver), secondOperand, siteWord);
    jit.emitFunctionEpilogue();
    Jump isAsyncGenerator = jit.branchTest32(CCallHelpers::NonZero, consumer, TrustedImm32(consumerIsAsyncGenerator));
    Jump hasNewSavedFrame = jit.branchTest32(CCallHelpers::NonZero, consumer, TrustedImm32(consumerOfStepHasNewSavedFrame));
    jit.move(result, secondOperand);
    checkStubOperands(awaitBySavingFrame(), { secondOperand, siteWord });
    jit.jumpToStub(awaitBySavingFrame());

    hasNewSavedFrame.link(&jit);
    jit.move(secondOperand, sent);
    jit.move(result, secondOperand);
    checkStubOperands(awaitWithSavedFrame(), { secondOperand, sent, siteWord });
    jit.jumpToStub(awaitWithSavedFrame());

    isAsyncGenerator.link(&jit);
    checkStubOperands(suspendGenerator(GeneratorSuspension::AsyncAwait), { secondOperand, result, siteWord });
    jit.jumpToStub(suspendGenerator(GeneratorSuspension::AsyncAwait));

    hasThrown.link(&jit);
    jit.emitFunctionEpilogue();
    jit.jumpToExceptionHandler();

    jit.align();
    jit.bindEntry(stepAsyncIteratorInEngine());
    checkStubOperands(stepAsyncIteratorInEngine(), { firstOperand, secondOperand, sent, consumer, siteWord });
    emitPushStepFrame(jit, firstOperand, consumer, siteWord, secondOperand);
    jit.move(firstOperand, operationArgumentGPR(1));
    jit.move(instanceGPR, operationArgumentGPR(0));
    jit.callOperation(Entry::operationAOTAsyncIteratorStep, jit.reuseScratch(StubRegister::Operation));
    jit.jump().linkTo(afterOperation, &jit);
}

static void emitLoadFrameOfAwaitingGenerator(StubAssembler& jit, GPRReg generator, GPRReg frame, GPRReg scratch, JumpList& otherwise)
{
    otherwise.append(jit.branch32(CCallHelpers::NotEqual, fieldOf(generator, AsyncGeneratorField::State), TrustedImm32(stateOf(JSAsyncGenerator::AsyncGeneratorSuspendReason::Await))));
    jit.load64(fieldOf(generator, AsyncGeneratorField::Next), frame);
    otherwise.append(jit.branchIfNotCell(frame));
    jit.load32(Address(frame, JSCell::structureIDOffset()), scratch);
    otherwise.append(jit.branch32(CCallHelpers::NotEqual, scratch, Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.savedFrameHeader))));
    otherwise.append(jit.branchTest32(CCallHelpers::Zero, Address(frame, SavedFrame::offsetOfLiveSlotMapOffsetPlusOne())));
}

static void emitStoreExecutingState(StubAssembler& jit, GPRReg generator)
{
    jit.store64(boxedInt32(static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Executing)), fieldOf(generator, AsyncGeneratorField::State));
}

static void emitBranchUnlessDriverGoesOnInCurrentContext(StubAssembler& jit, GPRReg frame, GPRReg scratch, JumpList& otherwise)
{
    Jump goesOnInContextOfProducer = jit.branchTest8(CCallHelpers::Zero, Address(frame, SavedFrame::offsetOfFlags()), TrustedImm32(SavedFrame::goesOnInContextOfItsAwaitFlag));
    Jump tracksNone = emitBranchIfTracksNoAsyncContext(jit, scratch);
    emitLoadCurrentAsyncContext(jit, scratch);
    otherwise.append(jit.branch64(CCallHelpers::NotEqual, scratch, Address(frame, SavedFrame::offsetOfAsyncContext())));
    tracksNone.link(&jit);
    goesOnInContextOfProducer.link(&jit);
}

enum class WaitingDriver : uint8_t { IsEnteredNext, MayGetJob };

static void emitLoadFrameOfWaitingDriver(StubAssembler& jit, WaitingDriver what, GPRReg driver, GPRReg frame, GPRReg scratch, JumpList& otherwise)
{
    otherwise.append(jit.branchIfNotCell(driver));
    jit.load32(Address(driver, JSCell::structureIDOffset()), scratch);
    Jump isSavedFrame = jit.branch32(CCallHelpers::Equal, scratch, Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.savedFrameHeader)));
    otherwise.append(jit.branchIfNotType(driver, JSAsyncGeneratorType));
    emitLoadFrameOfAwaitingGenerator(jit, driver, frame, scratch, otherwise);
    if (what == WaitingDriver::IsEnteredNext)
        emitBranchUnlessDriverGoesOnInCurrentContext(jit, frame, scratch, otherwise);
    if (what == WaitingDriver::IsEnteredNext)
        emitStoreExecutingState(jit, driver);
    Jump hasFrame = jit.jump();
    isSavedFrame.link(&jit);
    jit.move(driver, frame);
    otherwise.append(jit.branchTest32(CCallHelpers::Zero, Address(frame, SavedFrame::offsetOfLiveSlotMapOffsetPlusOne())));
    if (what == WaitingDriver::IsEnteredNext)
        emitBranchUnlessDriverGoesOnInCurrentContext(jit, frame, scratch, otherwise);
    hasFrame.link(&jit);
}

static constexpr int32_t flagsOfStep(AsyncGeneratorStepStatus status) { return SavedFrame::isEnteredByJobLoopFlag | static_cast<int32_t>(status) << SavedFrame::stepStatusShift; }

void emitDeliverYieldToSuspendedConsumer(StubAssembler& jit, const YieldDeliveryRegisters& registers, JumpList& slowPath)
{
    const auto [yielded, producer, driver, consumerFrame, word, other] = registers;
    RELEASE_ASSERT(noOverlap(yielded, producer, driver, consumerFrame, word, other, instanceGPR));

    slowPath.append(jit.branchTest8(CCallHelpers::NonZero, Address(instanceGPR, AOT_INSTANCE_OFFSET(awaitMustSuspend))));
    Jump hasReturned = branchIfBodyHasReturned(jit, producer);
    emitBranchUnlessYieldEndsStep(jit, producer, yielded, word, other, slowPath);
    jit.load64(fieldOf(producer, AsyncGeneratorField::ResumePromise), driver);
    emitLoadFrameOfWaitingDriver(jit, WaitingDriver::IsEnteredNext, driver, consumerFrame, word, slowPath);

    emitFinishOnlyRequestAtYield(jit, producer, word);
    jit.store8(TrustedImm32(flagsOfStep(AsyncGeneratorStepStatus::Yielded)), Address(consumerFrame, SavedFrame::offsetOfFlags()));
    Jump isDelivered = jit.jump();

    hasReturned.link(&jit);
    Jump isNotCell = jit.branchIfNotCell(yielded);
    slowPath.append(jit.branchIfType(yielded, SentinelType));
    isNotCell.link(&jit);
    emitBranchUnlessOnlyRequestSettles(jit, producer, word, other, slowPath);
    jit.load64(fieldOf(producer, AsyncGeneratorField::ResumePromise), driver);
    emitLoadFrameOfWaitingDriver(jit, WaitingDriver::IsEnteredNext, driver, consumerFrame, word, slowPath);
    emitFinishOnlyRequest(jit, producer, static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Completed), word);
    jit.store8(TrustedImm32(flagsOfStep(AsyncGeneratorStepStatus::Completed)), Address(consumerFrame, SavedFrame::offsetOfFlags()));
    isDelivered.link(&jit);
}

void emitAwaitYieldedValue(StubAssembler& jit, const AwaitRegisters& registers, const JobRegisters& job, JumpList& isLeftToEngine)
{
    const GPRReg generator = registers.savedFrame;
    isLeftToEngine.append(jit.branch32(CCallHelpers::NotEqual, fieldOf(generator, AsyncGeneratorField::State), TrustedImm32(suspendedAtYield)));
    emitRunGeneratorJobWhenSettled(jit, InternalMicrotask::AsyncGeneratorYieldAwaited, registers, job, std::nullopt, isLeftToEngine);
    jit.store64(boxedInt32(stateOf(JSAsyncGenerator::AsyncGeneratorSuspendReason::Await)), fieldOf(generator, AsyncGeneratorField::State));
}

void emitTakeBodyCallJob(StubAssembler& jit, const GeneratorJobRegisters& registers, JumpList& isLeftToJobLoop)
{
    const auto [queue, slot, word, driver, saved, mode, value] = registers;
    RELEASE_ASSERT(noOverlap(queue, slot, word, driver, saved, mode, value, instanceGPR));
    jit.load64(argumentOfJob(slot, 2), driver);
    emitLoadFrameOfAwaitingGenerator(jit, driver, saved, word, isLeftToJobLoop);
    emitPutAsyncContextOfJobInPlace(jit, argumentOfJob(slot, 3), word, value, isLeftToJobLoop);
    jit.load64(argumentOfJob(slot, 1), value);
    emitDequeueHeadJob(jit, queue, word);
    emitStoreExecutingState(jit, driver);
    jit.store8(TrustedImm32(SavedFrame::isEnteredByJobLoopFlag), Address(saved, SavedFrame::offsetOfFlags()));
}

void emitTakeDriverResumeJob(StubAssembler& jit, const GeneratorJobRegisters& registers, JumpList& isLeftToJobLoop)
{
    const auto [queue, slot, word, driver, saved, mode, value] = registers;
    const GPRReg flags = mode;
    static_assert(JSValue::ValueTrue == (JSValue::ValueFalse | 1) && !(JSValue::ValueFalse & 1));
    static_assert(static_cast<int32_t>(AsyncGeneratorStepStatus::Completed) == static_cast<int32_t>(AsyncGeneratorStepStatus::Yielded) + 1);
    RELEASE_ASSERT(noOverlap(queue, slot, word, driver, saved, mode, value, instanceGPR));
    jit.load64(argumentOfJob(slot, 0), flags);
    jit.xor64(TrustedImm32(JSValue::ValueFalse), flags);
    isLeftToJobLoop.append(jit.branchTest64(CCallHelpers::NonZero, flags, TrustedImm32(~1)));
    jit.load64(argumentOfJob(slot, 2), driver);
    emitLoadFrameOfWaitingDriver(jit, WaitingDriver::MayGetJob, driver, saved, word, isLeftToJobLoop);
    emitPutAsyncContextOfJobInPlace(jit, argumentOfJob(slot, 3), word, value, isLeftToJobLoop);
    Jump isAsyncFunction = jit.branchPtr(CCallHelpers::Equal, driver, saved);
    emitStoreExecutingState(jit, driver);
    isAsyncFunction.link(&jit);
    jit.load64(argumentOfJob(slot, 1), value);
    emitDequeueHeadJob(jit, queue, word);
    jit.lshift32(TrustedImm32(SavedFrame::stepStatusShift), flags);
    jit.add32(TrustedImm32(flagsOfStep(AsyncGeneratorStepStatus::Yielded)), flags);
    jit.store8(flags, Address(saved, SavedFrame::offsetOfFlags()));
    jit.move(TrustedImm32(static_cast<int32_t>(ResumeMode::Next)), mode);
}

void emitTakeYieldAwaitedJob(StubAssembler& jit, const GeneratorJobRegisters& registers, JumpList& isLeftToJobLoop, JumpList& hasQueuedDriver)
{
    const auto [queue, slot, word, driver, saved, mode, value] = registers;
    const GPRReg producer = mode;
    RELEASE_ASSERT(noOverlap(queue, slot, word, driver, saved, mode, value, instanceGPR));
    jit.load64(argumentOfJob(slot, 2), producer);
    isLeftToJobLoop.append(jit.branch32(CCallHelpers::NotEqual, fieldOf(producer, AsyncGeneratorField::State), TrustedImm32(stateOf(JSAsyncGenerator::AsyncGeneratorSuspendReason::Await))));
    isLeftToJobLoop.append(jit.branch64(CCallHelpers::NotEqual, fieldOf(producer, AsyncGeneratorField::Queue), TrustedImm64(JSValue::ValueNull)));
    isLeftToJobLoop.append(branchIfRealmWatchpointSetIsNotWatched(jit, OBJECT_OFFSETOF(JSGlobalObject, m_promiseThenWatchpointSet), word));
    jit.load64(fieldOf(producer, AsyncGeneratorField::ResumePromise), driver);
    emitLoadFrameOfWaitingDriver(jit, WaitingDriver::MayGetJob, driver, saved, word, isLeftToJobLoop);
    isLeftToJobLoop.append(jit.branchTest8(CCallHelpers::Zero, Address(queue, MicrotaskQueue::offsetOfIsScheduledToRun())));
    emitPutAsyncContextOfJobInPlace(jit, argumentOfJob(slot, 3), word, value, isLeftToJobLoop);
    emitBranchUnlessDriverGoesOnInCurrentContext(jit, saved, word, isLeftToJobLoop);
    jit.load64(argumentOfJob(slot, 1), value);
    emitDequeueHeadJob(jit, queue, word);
    emitFinishOnlyRequestAtYield(jit, producer, word);

    jit.load64(Address(queue, MicrotaskQueue::offsetOfStart()), word);
    Jump isNextToRun = jit.branch64(CCallHelpers::Equal, word, Address(queue, MicrotaskQueue::offsetOfEnd()));
    JumpList cannotHappen;
    const JobRegisters job { queue, slot, saved, word };
    emitReserveJob(jit, job, cannotHappen);
    emitFillJob(jit, { InternalMicrotask::AsyncGeneratorDriverResume, JSPromise::Status::Fulfilled, value, driver, JobAsyncContext::Current, JSValue::ValueFalse }, job);
    hasQueuedDriver.append(jit.jump());
    cannotHappen.link(&jit);
    jit.breakpoint();

    isNextToRun.link(&jit);
    Jump isAsyncFunction = jit.branchPtr(CCallHelpers::Equal, driver, saved);
    emitStoreExecutingState(jit, driver);
    isAsyncFunction.link(&jit);
    jit.store8(TrustedImm32(flagsOfStep(AsyncGeneratorStepStatus::Yielded)), Address(saved, SavedFrame::offsetOfFlags()));
    jit.move(TrustedImm32(static_cast<int32_t>(ResumeMode::Next)), mode);
}

StubSignature signatureOfNewHeapFrame(StubKey) { return StubSignature::withGPRResult({ gprOf(StubRegister::A1), gprOf(StubRegister::A2) }); }

void generateNewHeapFrame(StubAssembler& jit)
{
    const GPRReg numberOfWords = jit.operand(0);
    const GPRReg resumeAddress = jit.operand(1);
    const GPRReg frame = jit.result();
    const FPRReg zeros = jit.allocateScratch(FPRInfo::fpRegT0);
    const GPRReg allocator = jit.allocateScratch(StubRegister::T9);
    const GPRReg index = jit.allocateScratch(StubRegister::T10);
    const GPRReg scratch = jit.allocateScratch(StubRegister::T11);
    static_assert(hasOneBitSet(MarkedSpace::sizeStep) && sizeof(Allocator) == sizeof(void*) && MarkedSpace::sizeStep == 2 * sizeof(uint64_t) && !(sizeof(SavedFrame) % MarkedSpace::sizeStep));
    static_assert(SavedFrame::offsetOfKind() == SavedFrame::offsetOfLiveSlotMapOffsetPlusOne() + 4 && SavedFrame::offsetOfFlags() == SavedFrame::offsetOfKind() + 3 && !static_cast<int32_t>(CoroutineKind::Generator) && !static_cast<int32_t>(SavedFrame::Continuation::None));
    RELEASE_ASSERT(numberOfWords == operationArgumentGPR(1) && resumeAddress == operationArgumentGPR(2));
    RELEASE_ASSERT(noOverlap(numberOfWords, resumeAddress, frame, allocator, index, scratch, instanceGPR));
    constexpr ptrdiff_t offsetOfAllocatorWithoutWords = CompleteSubspace::offsetOfAllocatorForSizeStep() + sizeof(SavedFrame) / MarkedSpace::sizeStep * sizeof(Allocator);

    static_assert(hasOneBitSet(numberOfReleasedHeapFrames));
    const BaseIndex releasedHeapFrame(instanceGPR, index, CCallHelpers::TimesEight, AOT_INSTANCE_OFFSET(coroutines.releasedHeapFrames));
    JumpList slowCases;
    JumpList allocates;
    jit.and32(TrustedImm32(numberOfReleasedHeapFrames - 1), numberOfWords, index);
    jit.loadPtr(releasedHeapFrame, frame);
    allocates.append(jit.branchTestPtr(CCallHelpers::Zero, frame));
    allocates.append(jit.branch64(CCallHelpers::NotEqual, numberOfWords, Address(frame, SavedFrame::offsetOfCapacityOfHeapFrame())));
    allocates.append(jit.branchTest8(CCallHelpers::NonZero, Address(instanceGPR, AOT_INSTANCE_OFFSET(mutatorShouldBeFenced))));
    jit.storePtr(CCallHelpers::TrustedImmPtr(nullptr), releasedHeapFrame);
    Jump reusesFrame = jit.jump();

    allocates.link(&jit);
    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(allocation.savedFrameSpace)), allocator);
    jit.add32(TrustedImm32(1), numberOfWords, index);
    jit.urshift32(TrustedImm32(1), index);
    jit.loadPtr(BaseIndex(allocator, index, CCallHelpers::TimesEight, offsetOfAllocatorWithoutWords), allocator);
    slowCases.append(jit.branchTestPtr(CCallHelpers::Zero, allocator));
    const AssemblyHelpers::FreeListRefill refill = allocateCellWithLateRefill(jit, frame, allocator, scratch, slowCases);
    jit.load64(Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.savedFrameHeader)), scratch);
    jit.store64(scratch, Address(frame));
    jit.store64(TrustedImm32(0), Address(frame, JSObject::butterflyOffset()));
    jit.store64(frame, Address(frame, SavedFrame::offsetOfPromiseOrWaiter()));
    jit.store64(numberOfWords, Address(frame, SavedFrame::offsetOfCapacityOfHeapFrame()));
    reusesFrame.link(&jit);
    jit.store64(TrustedImm32(0), Address(frame, SavedFrame::offsetOfAsyncContext()));
    jit.store64(numberOfWords, Address(frame, SavedFrame::offsetOfNumberOfWords()));
    jit.move(TrustedImm64(static_cast<int64_t>(static_cast<uint64_t>(SavedFrame::liesOnHeapBit) << 48 | static_cast<uint64_t>(SavedFrame::isSuspendedAtYieldFlag) << 56)), scratch);
    jit.store64(scratch, Address(frame, SavedFrame::offsetOfLiveSlotMapOffsetPlusOne()));
    emitStoreResumeAddressThatCallerHasSigned(jit, resumeAddress, frame);
    jit.add32(TrustedImm32(1), numberOfWords, index);
    jit.and32(TrustedImm32(~1), index);
    jit.moveZeroToDouble(zeros);
    Label next = jit.label();
    jit.storeVector(zeros, BaseIndex(frame, index, CCallHelpers::TimesEight, SavedFrame::offsetOfWords() - 2 * static_cast<int32_t>(sizeof(uint64_t))));
    jit.branchSub32(CCallHelpers::NonZero, TrustedImm32(2), index).linkTo(next, &jit);
    fenceAfterAllocation(jit);
    jit.returnToCaller();

    emitLateRefill(jit, refill, slowCases);
    slowCases.link(&jit);
    OperationCall call {
        .returns = OperationCall::Returns::Value,
        .saves = OperationCall::Saves::CallerSavedRegisters,
        .checksException = false,
    };
    jit.callOperationAndReturn(Entry::operationAOTNewHeapFrame, call);
}

StubSignature signatureOfNewAsyncGenerator(StubKey) { return StubSignature::withGPRResult({ gprOf(StubRegister::A1) }); }

void generateNewAsyncGenerator(StubAssembler& jit)
{
    const GPRReg closure = jit.operand(0);
    const GPRReg generator = jit.result();
    const GPRReg allocator = jit.allocateScratch(StubRegister::T9);
    const GPRReg structure = jit.allocateScratch(StubRegister::T10);
    const GPRReg scratch = jit.allocateScratch(StubRegister::T11);
    constexpr int32_t rareDataTag = static_cast<int32_t>(JSFunction::rareDataTag);
    constexpr int32_t offsetOfStructureID = static_cast<int32_t>(FunctionRareData::offsetOfInternalFunctionAllocationProfile() + InternalFunctionAllocationProfile::offsetOfStructureID());
    RELEASE_ASSERT(closure == operationArgumentGPR(1));
    RELEASE_ASSERT(noOverlap(closure, generator, allocator, structure, scratch, instanceGPR));

    JumpList slowCases;
    if (static_cast<GeneratorFunctionOrigin>(jit.key().form()) == GeneratorFunctionOrigin::Library) {
        jit.load32(Address(closure, JSCell::structureIDOffset()), structure);
        slowCases.append(jit.branch32(CCallHelpers::NotEqual, structure, Address(instanceGPR, AOT_INSTANCE_OFFSET(closures.closureHeaders) + closureStructureOfGeneratorFunctions(true) * sizeof(uint64_t))));
        jit.load32(Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.structureIDsOfGeneratorsOfLibrary) + sizeof(uint32_t)), structure);
        slowCases.append(jit.branchTest32(CCallHelpers::Zero, structure));
        decodeStructureID(jit, structure);
    } else {
        jit.loadPtr(Address(closure, JSFunction::offsetOfExecutableOrRareData()), structure);
        slowCases.append(jit.branchTestPtr(CCallHelpers::Zero, structure, TrustedImm32(rareDataTag)));
        jit.load32(Address(structure, offsetOfStructureID - rareDataTag), structure);
        slowCases.append(jit.branchTest32(CCallHelpers::Zero, structure));
        decodeStructureID(jit, structure);
        jit.loadRuntimePointer(Entry::AsyncGeneratorClassInfo, scratch);
        slowCases.append(jit.branchPtr(CCallHelpers::NotEqual, scratch, Address(structure, Structure::classInfoOffset())));
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(globalObject)), scratch);
        slowCases.append(jit.branchPtr(CCallHelpers::NotEqual, scratch, Address(structure, Structure::realmOffset())));
    }

    jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(coroutines.asyncGeneratorAllocator)), allocator);
    slowCases.append(jit.branchTestPtr(CCallHelpers::Zero, allocator));
    const AssemblyHelpers::FreeListRefill refill = allocateCellWithLateRefill(jit, generator, allocator, scratch, slowCases);
    jit.emitStoreStructureWithTypeInfo(structure, generator, scratch);
    jit.store64(TrustedImm32(0), Address(generator, JSObject::butterflyOffset()));
    const auto initialValues = JSAsyncGenerator::initialValues();
    jit.move(TrustedImm64(JSValue::ValueUndefined), scratch);
    for (unsigned index = 0; index < initialValues.size(); ++index) {
        const Address field(generator, JSAsyncGenerator::offsetOfInternalField(index));
        if (initialValues[index].isUndefined())
            jit.store64(scratch, field);
        else
            jit.store64(TrustedImm64(JSValue::encode(initialValues[index])), field);
    }
    // A compiled async generator keeps its locals in its saved frame, so it has no frame slot. The
    // collector reads the count of them from the word behind the fields.
    static_assert(JSAsyncGenerator::offsetOfNumberOfFrameSlots() + sizeof(uint64_t) == sizeof(JSAsyncGenerator));
    jit.store64(TrustedImm32(0), Address(generator, JSAsyncGenerator::offsetOfNumberOfFrameSlots()));
    fenceAfterAllocation(jit);
    jit.returnToCaller();

    emitLateRefill(jit, refill, slowCases);

    slowCases.link(&jit);
    jit.callOperationAndReturn(Entry::operationAOTNewAsyncGenerator, { .returns = OperationCall::Returns::Value, .saves = OperationCall::Saves::CallerSavedRegisters });
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
