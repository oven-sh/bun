/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStubsOperations.h"

#if ENABLE(AOT)

#include "AOTConvention.h"
#include "AOTInstance.h"
#include "AOTState.h"
#include "AOTStubHelpers.h"
#include "AOTStubRegisters.h"
#include "AOTStubsExceptions.h"
#include "Exception.h"

namespace JSC { namespace AOT {

static constexpr OperationCall operationCallOf(const OperationCallShape& shape)
{
    return { .returns = shape.returns, .firstArgument = shape.firstArgument, .saves = shape.saves, .checksException = shape.checksException, .pollsBeforeReturning = shape.pollsBeforeReturning };
}

static StubSignature operationCallSignature(OperationCall::Returns returns, GPRReg immediate)
{
    StubSignature signature;
    signature.immediate = immediate;
    switch (returns) {
    case OperationCall::Returns::Value:
        signature.result = StubResult::GPR;
        signature.firstResult = GPRInfo::returnValueGPR;
        break;
    case OperationCall::Returns::Void:
        break;
    case OperationCall::Returns::Double:
        signature.result = StubResult::FPR;
        signature.firstResult = FPRInfo::returnValueFPR;
        break;
    case OperationCall::Returns::Pair:
        signature.result = StubResult::TwoGPRs;
        signature.firstResult = GPRInfo::returnValueGPR;
        signature.secondResult = GPRInfo::returnValueGPR2;
        break;
    }
    return signature;
}

#if CPU(ARM64)
static void emitFramelessCallerFrame(StubAssembler& jit)
{
    jit.pushPair(GPRInfo::callFrameRegister, faultCallerLinkGPR);
    jit.move(CCallHelpers::stackPointerRegister, GPRInfo::callFrameRegister);
}
#endif

StubSignature signatureOfSaveFPRs(StubKey)
{
    return StubSignature::withoutResult({ });
}

StubSignature signatureOfRestoreFPRs(StubKey)
{
    return StubSignature::withoutResult({ });
}

#if CPU(X86_64)
static Address slotOfSavedFPR(unsigned index)
{
    return Address(CCallHelpers::stackPointerRegister, (1 + index * wordsOfSavedFPR) * sizeof(CPURegister));
}

void generateSaveFPRs(StubAssembler& jit)
{
    for (unsigned i = 0; i < 16; ++i)
        jit.storeVector(static_cast<FPRReg>(X86Registers::xmm0 + i), slotOfSavedFPR(i));
    jit.returnToCaller();
}

void generateRestoreFPRs(StubAssembler& jit)
{
    for (unsigned i = 0; i < 16; ++i)
        jit.loadVector(slotOfSavedFPR(i), static_cast<FPRReg>(X86Registers::xmm0 + i));
    jit.returnToCaller();
}
#else
void generateSaveFPRs(StubAssembler&)
{
    RELEASE_ASSERT_NOT_REACHED();
}

void generateRestoreFPRs(StubAssembler&)
{
    RELEASE_ASSERT_NOT_REACHED();
}
#endif

StubSignature signatureOfCallOperation(StubKey key)
{
    return operationCallSignature(operationCallShapes[key.form()].returns, gprOf(stubImmediateRegister));
}

void generateCallOperation(StubAssembler& jit)
{
    jit.callOperationAndReturn(jit.immediate(), operationCallOf(operationCallShapes[jit.key().form()]));
}

StubSignature signatureOfTailCallOperation(StubKey)
{
    StubSignature signature;
    signature.immediate = gprOf(stubImmediateRegister);
    return signature;
}

void generateTailCallOperation(StubAssembler& jit)
{
    jit.tailCallOperation(jit.immediate(), static_cast<OperationCall::FirstArgument>(jit.key().form()));
}

StubSignature signatureOfCallOperationPreservingRegisters(StubKey key)
{
    StubSignature signature = operationCallSignature(preservingCallShapes[key.form()].returns, preservingCallImmediateGPR);
    if (signature.result == StubResult::GPR)
        signature.firstResult = resultGPROfPreservingCall();
    return signature;
}

void generateCallOperationPreservingRegisters(StubAssembler& jit)
{
    OperationCall call = operationCallOf(preservingCallShapes[jit.key().form()]);
    if (call.returns == OperationCall::Returns::Value && resultGPROfPreservingCall() != GPRInfo::returnValueGPR)
        call.valueDestination = resultGPROfPreservingCall();
    if (call.firstArgument == OperationCall::FirstArgument::Instance) {
        std::span<const GPRReg> registers = registersThatPreservingCallsTakeArgumentsIn();
        call.secondArgumentIn = registers[0];
        call.thirdArgumentIn = registers[1];
        if (registers.size() > 2) {
            call.fourthArgumentIn = registers[2];
            call.fifthArgumentIn = registers[3];
        }
    }
    jit.callOperationAndReturn(jit.immediate(), call);
}

static_assert(MacroAssembler::numberOfRegisters() <= ThrowSiteWord::numberOfRegistersPerBank && MacroAssembler::numberOfFPRegisters() <= ThrowSiteWord::numberOfRegistersPerBank);

static void storeRegisterBanks(StubAssembler& jit)
{
    constexpr GPRReg sp = CCallHelpers::stackPointerRegister;
    constexpr unsigned numberOfStoredGPRs = ThrowSiteWord::numberOfStoredGPRs;
    static_assert(!((numberOfStoredGPRs + ThrowSiteWord::numberOfStoredFPRs) % 2));
    jit.subPtr(TrustedImm32((numberOfStoredGPRs + ThrowSiteWord::numberOfStoredFPRs) * 8), sp);
#if CPU(ARM64)
    for (unsigned i = 0; i < numberOfStoredGPRs; i += 2) {
        if (i == 18)
            jit.storePair64(ARM64Registers::x19, ARM64Registers::x19, sp, TrustedImm32(i * 8));
        else
            jit.storePair64(static_cast<GPRReg>(ARM64Registers::x0 + i), static_cast<GPRReg>(ARM64Registers::x0 + i + 1), sp, TrustedImm32(i * 8));
    }
    for (unsigned i = 0; i < 32; i += 2)
        jit.storePairDouble(static_cast<FPRReg>(ARM64Registers::q0 + i), static_cast<FPRReg>(ARM64Registers::q0 + i + 1), Address(sp, (numberOfStoredGPRs + i) * 8));
#else
    for (unsigned i = 0; i < 16; ++i)
        jit.store64(static_cast<GPRReg>(X86Registers::eax + i), Address(sp, i * 8));
    for (unsigned i = 0; i < 16; ++i)
        jit.storeDouble(static_cast<FPRReg>(X86Registers::xmm0 + i), Address(sp, (numberOfStoredGPRs + i) * 8));
#endif
}

static void loadRegisterBanks(StubAssembler& jit)
{
    constexpr GPRReg sp = CCallHelpers::stackPointerRegister;
    constexpr unsigned numberOfStoredGPRs = ThrowSiteWord::numberOfStoredGPRs;
#if CPU(ARM64)
    for (unsigned i = 0; i < numberOfStoredGPRs; i += 2) {
        if (i == 18)
            jit.load64(Address(sp, 19 * 8), ARM64Registers::x19);
        else
            jit.loadPair64(sp, TrustedImm32(i * 8), static_cast<GPRReg>(ARM64Registers::x0 + i), static_cast<GPRReg>(ARM64Registers::x0 + i + 1));
    }
    for (unsigned i = 0; i < 32; i += 2)
        jit.loadPairDouble(Address(sp, (numberOfStoredGPRs + i) * 8), static_cast<FPRReg>(ARM64Registers::q0 + i), static_cast<FPRReg>(ARM64Registers::q0 + i + 1));
#else
    for (unsigned i = 0; i < 16; ++i) {
        GPRReg reg = static_cast<GPRReg>(X86Registers::eax + i);
        if (reg != X86Registers::esp && reg != X86Registers::ebp)
            jit.load64(Address(sp, i * 8), reg);
    }
    for (unsigned i = 0; i < 16; ++i)
        jit.loadDouble(Address(sp, (numberOfStoredGPRs + i) * 8), static_cast<FPRReg>(X86Registers::xmm0 + i));
#endif
}

static void dumpRegistersAndThrow(StubAssembler& jit, ThrowSiteSource source)
{
    constexpr GPRReg site = operationArgumentGPR(2);
    const bool isFrameless = jit.key().callerFrame() == CallerFrame::Frameless;
    const bool isFault = source == ThrowSiteSource::FaultSite;
    RELEASE_ASSERT(!isFrameless || isFault);
#if CPU(ARM64)
    if (isFrameless)
        emitFramelessCallerFrame(jit);
    jit.emitFunctionPrologue();
    storeRegisterBanks(jit);
    jit.move(CCallHelpers::linkRegister, site);
#else
    if (isFrameless)
        jit.emitFunctionPrologue();
    if (isFault)
        jit.push(CCallHelpers::s_scratchRegister);
    jit.emitFunctionPrologue();
    storeRegisterBanks(jit);
    jit.loadPtr(Address(GPRInfo::callFrameRegister, sizeof(void*)), site);
#endif
    auto callThrowOperation = [&] {
        jit.move(CCallHelpers::stackPointerRegister, operationArgumentGPR(1));
        jit.move(instanceGPR, operationArgumentGPR(0));
        jit.move(TrustedImm32(static_cast<uint32_t>(source)), operationArgumentGPR(3));
        jit.callOperation(Entry::operationAOTThrowAtSite, jit.allocateScratch(StubRegister::T9));
        jit.bindReturnLabel(StubFrameKind::FirstOfTwoReads);
    };
    if (!isFrameless) {
        jit.withSavedRegisters(RegisterSet::registersToSaveForCCall(RegisterSet::allScalarRegisters()), callThrowOperation);
        loadRegisterBanks(jit);
        jit.emitFunctionEpilogue();
        jit.jumpToStub(handleException(true));
        return;
    }
    callThrowOperation();
    jit.emitFunctionEpilogue();
    jit.jumpToExceptionHandler();
}

StubSignature signatureOfThrowAtSite(StubKey key)
{
    StubSignature signature;
    if (static_cast<ThrowSiteSource>(key.form()) == ThrowSiteSource::WordInRegister)
        signature.addOperand(throwWordGPR);
    return signature;
}

void generateThrowAtSite(StubAssembler& jit)
{
    dumpRegistersAndThrow(jit, static_cast<ThrowSiteSource>(jit.key().form()));
}

StubSignature signatureOfThrowAtFault(StubKey)
{
    return { };
}

void generateThrowAtFault(StubAssembler& jit)
{
    dumpRegistersAndThrow(jit, ThrowSiteSource::FaultSite);
}

static GPRReg registerOfPreludeAnswer(StubAssembler& jit)
{
    return jit.key().family() == StubFamily::CallOperationPreservingRegisters ? jit.result() : jit.reuseScratch(StubRegister::R0);
}

enum class CaughtWord : uint8_t { Value, Exception, ValueAndException };

static PreludeExit emitCatchPrelude(StubAssembler& jit, CaughtWord wanted)
{
    if (jit.key().family() != StubFamily::TailCallOperation && jit.signature().result != StubResult::GPR)
        return PreludeExit::CallsOperation;
    const GPRReg value = registerOfPreludeAnswer(jit);
    Address thrownValue(instanceGPR, AOT_INSTANCE_OFFSET(runtime.exceptions.thrownValue));
    jit.load64(thrownValue, value);
    JumpList callsOperation;
    callsOperation.append(jit.branchTest64(CCallHelpers::Zero, value));
    switch (wanted) {
    case CaughtWord::Value:
        jit.store64(TrustedImm32(0), thrownValue);
        jit.returnToCaller();
        break;
    case CaughtWord::Exception:
        callsOperation.append(jit.branchIfNotCell(value));
        callsOperation.append(jit.branchIfNotType(value, CellType));
        jit.store64(TrustedImm32(0), thrownValue);
        jit.returnToCaller();
        break;
    case CaughtWord::ValueAndException: {
        const GPRReg exception = jit.clobberRegister(GPRInfo::returnValueGPR2);
        jit.store64(TrustedImm32(0), thrownValue);
        jit.move(TrustedImm32(0), exception);
        Jump isNotCell = jit.branchIfNotCell(value);
        Jump isException = jit.branchIfType(value, CellType);
        isNotCell.link(&jit);
        jit.returnToCaller();
        isException.link(&jit);
        jit.move(value, exception);
        jit.load64(Address(exception, Exception::valueOffset()), value);
        jit.returnToCaller();
        break;
    }
    }
    callsOperation.link(&jit);
    return PreludeExit::CallsOperation;
}

PreludeExit emitCatchPrelude(StubAssembler& jit)
{
    return emitCatchPrelude(jit, CaughtWord::Value);
}

PreludeExit emitCatchExceptionPrelude(StubAssembler& jit)
{
    return emitCatchPrelude(jit, CaughtWord::Exception);
}

PreludeExit emitCatchValueAndExceptionPrelude(StubAssembler& jit)
{
    return emitCatchPrelude(jit, CaughtWord::ValueAndException);
}

PreludeExit emitAddressOfThrowPrelude(StubAssembler& jit)
{
    if (jit.key().family() != StubFamily::TailCallOperation && jit.signature().result != StubResult::GPR)
        return PreludeExit::CallsOperation;
    jit.loadCallerReturnAddress(0, registerOfPreludeAnswer(jit));
    jit.returnToCaller();
    return PreludeExit::CallsOperation;
}

static std::optional<OperationCallShape> tryGetShapeOfOperationCall(StubKey key)
{
    if (key.family() == StubFamily::CallOperation)
        return operationCallShapes[key.form()];
    if (key.family() == StubFamily::CallOperationPreservingRegisters)
        return preservingCallShapes[key.form()];
    return std::nullopt;
}

static PreludeExit emitThrowPrelude(StubAssembler& jit, bool endsCleanup)
{
    std::optional<OperationCallShape> shape = tryGetShapeOfOperationCall(jit.key());
    if (!shape || shape->returns != OperationCall::Returns::Void || shape->firstArgument != OperationCall::FirstArgument::Instance || !shape->checksException)
        return PreludeExit::CallsOperation;
    jit.store64(operationArgumentGPR(1), Address(instanceGPR, AOT_INSTANCE_OFFSET(runtime.exceptions.thrownValue)));
    if (endsCleanup) {
        const GPRReg returnAddress = jit.allocateScratch(StubRegister::T9);
        const GPRReg state = jit.allocateScratch(StubRegister::T10);
        jit.loadCallerReturnAddress(0, returnAddress);
        jit.loadPtr(Address(instanceGPR, AOT_INSTANCE_OFFSET(state)), state);
        jit.storePtr(returnAddress, Address(state, OBJECT_OFFSETOF(State, rawReturnAddressOfThrowAfterCleanup)));
        jit.store64(operationArgumentGPR(2), Address(state, OBJECT_OFFSETOF(State, keptByCleanup)));
    }
    jit.jumpToExceptionHandler();
    return PreludeExit::Returns;
}

PreludeExit emitThrowPrelude(StubAssembler& jit)
{
    return emitThrowPrelude(jit, false);
}

PreludeExit emitThrowAfterCleanupPrelude(StubAssembler& jit)
{
    return emitThrowPrelude(jit, true);
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
