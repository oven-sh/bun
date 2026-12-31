/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStubAssembler.h"

#if ENABLE(AOT)

#include "AOTConvention.h"
#include "AOTInstance.h"
#include "AOTStubFrontEnds.h"
#include "AOTStubRegisters.h"
#include "AOTStubsCallHost.h"
#include "AOTStubsCoroutines.h"
#include "AOTStubsExceptions.h"
#include "AOTStubsOperations.h"
#include "AOTStubsPolls.h"
#include "AOTStubsRegExp.h"
#include "AOTStubsValues.h"
#include "AOTVector.h"
#include "AssemblerPolicy.h"
#include "LinkBuffer.h"
#include "StackAlignment.h"
#include "StackManager.h"
#include <algorithm>
#include <utility>
#include <wtf/DataLog.h>

namespace JSC { namespace AOT {

void readTagsFromInstance(CCallHelpers& jit)
{
#if CPU(X86_64)
    jit.readTagsFromMemory(CCallHelpers::Address(instanceGPR, AOT_INSTANCE_OFFSET(numberTag)), CCallHelpers::Address(instanceGPR, AOT_INSTANCE_OFFSET(notCellMask)));
#else
    UNUSED_PARAM(jit);
#endif
}

static CPUFeatureSet featuresOfStubs(CPUFeatureSet features)
{
#if CPU(X86_64)
    return features.with(CPUFeature::Popcnt);
#else
    return features;
#endif
}

StubAssembler::StubAssembler(const StubOptions& options, const StubCatalog& catalog, PCRelativeReach addressReach)
    : m_options(options)
    , m_catalog(catalog)
    , m_relocations(*this, AssemblerPolicy::forImage(featuresOfStubs(options.targetFeatures)))
    , m_addressReach(addressReach)
{
    readTagsFromInstance(*this);
}

StubRecording StubAssembler::generate(StubKey body)
{
    return generateBody(body, [](StubAssembler& jit) {
        if (isOperationCallHead(jit.key()))
            jit.emitOperationCallHead();
        else
            generatorOf(jit.key().family()).generate(jit);
    });
}

StubRecording StubAssembler::generateBody(StubKey body, const ScopedLambda<void(StubAssembler&)>& generator)
{
    RELEASE_ASSERT(exists(body) && bodyOf(body) == body);
    RELEASE_ASSERT(!m_key.hasFamily());

    m_key = body;
    m_callPosition = CallPosition::Ordinary;
    m_signature = signatureOf(key());
    m_recording = { };
    m_recording.body = body;
    m_allocated = RegisterSet();
    m_clobberedOperands = RegisterSet();
    m_borrowedFPRs = RegisterSet();
    m_savedRegisterStack.clear();
    m_boxesBooleanAtEveryReturn = false;
    m_stubBehindEveryReturn = std::nullopt;
    m_outOfLineParts.clear();
    m_entriesBehindTheirHeads.clear();

    if (m_signature.filledOutOfResultInFrontOfBody) {
        const unsigned sizeOfHead = sizeOfHeadOfStub(m_signature.movedIntoResultInFront ? entryInFrontOfStubThatDoesTwoMoves : entryInFrontOfStub);
        alignWhatStandsBehind(sizeOfHead);
        const size_t begin = m_assembler.codeSize();
        CCallHelpers::move(GPRInfo::returnValueGPR, m_signature.filledOutOfResultInFrontOfBody.gpr());
        if (m_signature.movedIntoResultInFront)
            CCallHelpers::move(m_signature.movedIntoResultInFront.gpr(), GPRInfo::returnValueGPR);
        RELEASE_ASSERT(m_assembler.codeSize() - begin == sizeOfHead);
    }
    if (!isOperationCallHead(body))
        align();
    Label start = label();
    m_headOfBody = start;
    const bool generatorBindsEntry = body.family() == StubFamily::CallValue;
    if (!generatorBindsEntry)
        emitIndirectBranchTargetIfNeeded(body);
    generator(*this);
    for (size_t index = 0; index < m_outOfLineParts.size(); ++index)
        std::exchange(m_outOfLineParts[index], nullptr)(*this);
    m_outOfLineParts.clear();
    RELEASE_ASSERT(!ENABLE_BRANCH_TARGET_IDENTIFICATION || indirectEntryOf(body) == IndirectEntry::None || m_recording.entries.contains(body) == generatorBindsEntry);
    if (!m_recording.entries.contains(body))
        bindEntryAt(body, start);

    if (!m_savedRegisterStack.isEmpty())
        crashWhileGenerating("a region that saves registers is still open at the end of the body"_s);
    checkHasNoBorrowedFPRs();
    size_t numberOfLegalEntries = 0;
    forEachEntryOf(body, [&](StubKey entry) {
        if (!m_recording.entries.contains(entry))
            crashWhileGenerating("an entry of the body was never bound"_s);
        recordSignatureRegisters(entry);
        ++numberOfLegalEntries;
    });
    RELEASE_ASSERT(numberOfLegalEntries == m_recording.entries.size());

    m_key = StubKey();
    return std::exchange(m_recording, { });
}

void StubAssembler::emitOperationCallHead()
{
    RELEASE_ASSERT(m_signature.immediate);
    Entry entry = entryAtOffset(*key().immediate());
    for (const OperationPrelude& prelude : operationPreludes()) {
        if (prelude.operation == entry && prelude.emit(*this) == PreludeExit::Returns)
            return;
    }
    if (key().family() == StubFamily::TailCallOperation) {
        tailCallOperation(entry, static_cast<OperationCall::FirstArgument>(key().form()));
        return;
    }
    jumpToOperationCallOf(entry);
}

void StubAssembler::jumpToOperationCallOf(Entry entry)
{
    recordCall(entry);
    move(TrustedImm32(offsetInRuntimeTable(entry)), *m_signature.immediate);
    if (key().family() == StubFamily::CallOperationPreservingRegisters && preservingCallShapes[key().form()].firstArgument == OperationCall::FirstArgument::Instance && hasPrelude(entryAtOffset(*key().immediate()))) {
        unsigned index = 1;
        for (GPRReg reg : registersThatPreservingCallsTakeArgumentsIn()) {
            recordClobber(reg);
            move(operationArgumentGPR(index++), reg);
        }
    }
    jumpToStub(key().withoutImmediate());
}

void StubAssembler::jumpToCallOfOperation(Entry entry)
{
    RELEASE_ASSERT(effectsOf(entry).mayThrow);
    constexpr StubKey callsOperation = AOT::callOperation(OperationCall::Returns::Value, OperationCall::FirstArgument::Instance);
    if (hasPrelude(entry)) {
        jumpToStub(callsOperation.withImmediate(offsetInRuntimeTable(entry)));
        return;
    }
    recordCall(entry);
    move(TrustedImm32(static_cast<int32_t>(offsetInRuntimeTable(entry))), reuseScratch(stubImmediateRegister));
    jumpToStub(callsOperation);
}

void StubAssembler::jumpToStubTakingImmediate()
{
    RELEASE_ASSERT(m_signature.immediate && m_key.immediate() && !isOperationCallHead(m_key));
    move(TrustedImm32(static_cast<int32_t>(*m_key.immediate())), *m_signature.immediate);
    jumpToStub(m_key.withoutImmediate());
}

void StubAssembler::recordSignatureRegisters(StubKey entry)
{
    StubSignature signature = signatureOf(entry);
    if (signature.filledOutOfResultInFront && !m_entriesBehindTheirHeads.contains(entry) && (signature.filledOutOfResultInFront != m_signature.filledOutOfResultInFrontOfBody || m_entryLabels.get(entry.bits()) != m_headOfBody))
        crashWhileGenerating("an entry that has an operand filled in front does not stand at the head of the body"_s);
    if (signature.firstResult)
        recordClobber(signature.firstResult);
    if (signature.secondResult)
        recordClobber(signature.secondResult);
    if (signature.immediate)
        recordClobber(*signature.immediate);
}

static ASCIILiteral nameOfCallerFrameOfStub(CallerFrame callerFrame)
{
    switch (callerFrame) {
    case CallerFrame::HasFrame:
        return "HasFrame"_s;
    case CallerFrame::Frameless:
        return "Frameless"_s;
    case CallerFrame::StubFrame:
        return "StubFrame"_s;
    case CallerFrame::KeepsNoFPRs:
        return "KeepsNoFPRs"_s;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

void StubAssembler::crashWhileGenerating(ASCIILiteral reason) const
{
    PrintStream& out = WTF::dataFile();
    out.print("AOT: cannot generate the stub "_s);
    if (m_key.hasFamily()) {
        const StubDescriptor& descriptor = descriptorOf(m_key.family());
        out.print(descriptor.name);
        if (m_key.form() < descriptor.formNames.size())
            out.print("."_s, descriptor.formNames[m_key.form()]);
        out.print(", count "_s, m_key.count(), ", "_s, nameOfCallerFrameOfStub(m_key.callerFrame()));
        if (std::optional<GPRReg> operandRegister = m_key.operandRegister())
            out.print(", operand in "_s, *operandRegister);
        if (std::optional<uint32_t> immediate = m_key.immediate())
            out.print(", immediate "_s, *immediate);
    }
    out.println(": "_s, reason);
    CRASH();
}

void StubAssembler::checkHasNoBorrowedFPRs() const
{
    if (!m_borrowedFPRs.isEmpty())
        crashWhileGenerating("it leaves the stub with a borrowed floating-point register"_s);
}

bool StubAssembler::isUnclobberedOperand(GPRReg gpr) const
{
    Reg reg(gpr);
    if (m_clobberedOperands.contains(reg, IgnoreVectors))
        return false;
    if (reg == m_signature.firstResult || reg == m_signature.secondResult || m_signature.immediate == gpr)
        return false;
    auto operands = std::span(m_signature.operands).first(m_signature.numberOfOperands);
    return std::ranges::find(operands, reg) != operands.end();
}

bool StubAssembler::isPreservedForCaller(GPRReg reg) const
{
    return isARM64() && m_key.callerFrame() == CallerFrame::Frameless && reg == faultCallerLinkGPR;
}

bool StubAssembler::canAllocate(StubRegister stubRegister) const
{
    GPRReg reg = gprOf(stubRegister);
    return reg != InvalidGPRReg && !m_allocated.contains(Reg(reg), IgnoreVectors) && canWrite(reg);
}

GPRReg StubAssembler::allocateScratch(StubRegister stubRegister)
{
    if (!canAllocate(stubRegister))
        crashWhileGenerating("a scratch register is taken, holds an operand, belongs to the caller, or does not exist on this CPU"_s);
    return reuseScratch(stubRegister);
}

GPRReg StubAssembler::reuseScratch(StubRegister stubRegister)
{
    GPRReg reg = gprOf(stubRegister);
    if (reg == InvalidGPRReg || !canWrite(reg))
        crashWhileGenerating("a reused register holds an operand, belongs to the caller, or does not exist on this CPU"_s);
    m_allocated.add(reg);
    recordClobber(reg);
    return reg;
}

GPRReg StubAssembler::savedScratch(StubRegister stubRegister)
{
    GPRReg reg = gprOf(stubRegister);
    if (reg == InvalidGPRReg || !isSaved(reg))
        crashWhileGenerating("a register that is taken for saved is not saved here, or does not exist on this CPU"_s);
    return reg;
}

FPRReg StubAssembler::allocateScratch(FPRReg reg)
{
    if (reg == InvalidFPRReg || m_allocated.contains(Reg(reg), IgnoreVectors) || m_borrowedFPRs.contains(Reg(reg), IgnoreVectors))
        crashWhileGenerating("a floating-point scratch register is taken"_s);
    m_allocated.add(reg, IgnoreVectors);
    recordClobber(reg);
    return reg;
}

void StubAssembler::saveFPR(FPRReg fpr, GPRReg gpr)
{
    if (m_borrowedFPRs.contains(Reg(fpr), IgnoreVectors))
        crashWhileGenerating("a borrowed floating-point register is saved twice"_s);
    if (!canWrite(gpr))
        crashWhileGenerating("the register that saves a floating-point register holds an operand or belongs to the caller"_s);
    m_borrowedFPRs.add(fpr, IgnoreVectors);
    recordClobber(gpr);
    moveDoubleTo64(fpr, gpr);
}

void StubAssembler::restoreFPR(FPRReg fpr, GPRReg gpr)
{
    move64ToDouble(gpr, fpr);
    m_borrowedFPRs.remove(fpr);
}

GPRReg StubAssembler::clobberOperand(unsigned index)
{
    GPRReg reg = operand(index);
    if (!isSaved(reg) && isPreservedForCaller(reg))
        crashWhileGenerating("a clobbered operand belongs to the caller"_s);
    m_clobberedOperands.add(reg);
    m_allocated.add(reg);
    recordClobber(reg);
    return reg;
}

GPRReg StubAssembler::clobberRegister(GPRReg reg)
{
    if (reg == InvalidGPRReg)
        crashWhileGenerating("a clobbered register does not exist on this CPU"_s);
    for (unsigned index = 0; index < m_signature.numberOfOperands; ++index) {
        if (m_signature.operands[index] == Reg(reg))
            return clobberOperand(index);
    }
    if (!canWrite(reg))
        crashWhileGenerating("a clobbered register belongs to the caller"_s);
    m_allocated.add(reg);
    recordClobber(reg);
    return reg;
}

void StubAssembler::recordClobber(Reg reg)
{
    if (!isSaved(reg))
        m_recording.clobberedInline.add(reg, IgnoreVectors);
}

void StubAssembler::recordClobbers(RegisterSet registers)
{
    if (!m_savedRegisterStack.isEmpty())
        registers.exclude(m_savedRegisterStack.last());
    m_recording.clobberedInline.merge(registers);
}

void StubAssembler::storePreservedRegisters(std::span<const GPRReg> saved)
{
    subPtr(TrustedImm32(alignedSizeOfRegisters(saved.size())), stackPointerRegister);
    for (size_t i = 0; i + 1 < saved.size(); i += 2)
        storePair64(saved[i], saved[i + 1], Address(stackPointerRegister, i * sizeof(CPURegister)));
    if (saved.size() % 2)
        store64(saved.back(), Address(stackPointerRegister, (saved.size() - 1) * sizeof(CPURegister)));
}

void StubAssembler::loadPreservedRegisters(std::span<const GPRReg> saved)
{
    for (size_t i = 0; i + 1 < saved.size(); i += 2)
        loadPair64(Address(stackPointerRegister, i * sizeof(CPURegister)), saved[i], saved[i + 1]);
    if (saved.size() % 2)
        load64(Address(stackPointerRegister, (saved.size() - 1) * sizeof(CPURegister)), saved.back());
    addPtr(TrustedImm32(alignedSizeOfRegisters(saved.size())), stackPointerRegister);
}

static constexpr unsigned firstWordOfSavedRegisters = isX86_64();

// With registers.size() for the index, the first word behind them all.
static unsigned wordOfSavedRegister(std::span<const Reg> registers, size_t index)
{
    unsigned word = firstWordOfSavedRegisters;
    for (size_t i = 0; i < registers.size(); ++i) {
        const unsigned words = registers[i].isFPR() ? wordsOfSavedFPR : 1;
        word = WTF::roundUpToMultipleOf(words, word);
        if (i == index)
            break;
        word += words;
    }
    return word;
}

StubAssembler::SavedRegisterArea StubAssembler::storeRegistersClobberedBy(StubCallee callee, bool hasResult, const RegisterSet& lostAnyway, std::span<const std::optional<GPRReg>> cellsToKeep, unsigned bytesLeftFreeAbove)
{
    Vector<Reg, 48> registers;
    registersClobberedBy(callee).forEach([&](Reg reg) {
        if (lostAnyway.contains(reg, IgnoreVectors))
            return;
        if (!hasResult || reg != Reg(GPRInfo::returnValueGPR))
            registers.append(reg);
    });
    const size_t numberToRestore = registers.size();
    for (std::optional<GPRReg> cell : cellsToKeep) {
        if (cell && !registers.contains(Reg(*cell)))
            registers.append(*cell);
    }
#if CPU(X86_64)
    unsigned bytes = alignedSizeOfRegisters(wordOfSavedRegister(registers, registers.size()) + 1) - sizeof(CPURegister);
    subPtr(TrustedImm32(bytes + bytesLeftFreeAbove), stackPointerRegister);
#else
    unsigned bytes = alignedSizeOfRegisters(registers.size());
    subPtr(TrustedImm32(bytes + bytesLeftFreeAbove), stackPointerRegister);
#endif
    for (unsigned i = 0; i < registers.size(); ++i) {
        Address address(stackPointerRegister, wordOfSavedRegister(registers, i) * sizeof(CPURegister));
#if CPU(ARM64)
        if (i + 1 < registers.size() && registers[i].isGPR() == registers[i + 1].isGPR()) {
            if (registers[i].isGPR())
                storePair64(registers[i].gpr(), registers[i + 1].gpr(), address);
            else
                storePairDouble(registers[i].fpr(), registers[i + 1].fpr(), address);
            ++i;
            continue;
        }
#endif
        if (registers[i].isGPR())
            storePtr(registers[i].gpr(), address);
        else if (isX86_64())
            storeVector(registers[i].fpr(), address);
        else
            storeDouble(registers[i].fpr(), address);
    }
    registers.shrink(numberToRestore);
    return { WTF::move(registers), bytes };
}

void StubAssembler::loadSavedRegisters(const SavedRegisterArea& area, StackPointerAfterLoads stackPointer)
{
    auto& registers = area.registers;
    for (unsigned i = 0; i < registers.size(); ++i) {
        Address address(stackPointerRegister, wordOfSavedRegister(registers, i) * sizeof(CPURegister));
#if CPU(ARM64)
        if (i + 1 < registers.size() && registers[i].isGPR() == registers[i + 1].isGPR()) {
            if (registers[i].isGPR())
                loadPair64(address, registers[i].gpr(), registers[i + 1].gpr());
            else
                loadPairDouble(address, registers[i].fpr(), registers[i + 1].fpr());
            ++i;
            continue;
        }
#endif
        if (registers[i].isGPR())
            loadPtr(address, registers[i].gpr());
        else if (isX86_64())
            loadVector(address, registers[i].fpr());
        else
            loadDouble(address, registers[i].fpr());
    }
    if (stackPointer == StackPointerAfterLoads::IsMovedBack)
        addPtr(TrustedImm32(area.bytes), stackPointerRegister);
}

void StubAssembler::recordCall(Entry entry)
{
    recordUse(entry);
    m_recording.operationsCalled.set(static_cast<size_t>(entry));
}

void StubAssembler::recordCallee(StubCallee callee)
{
    RegisterSet clobbered = registersClobberedBy(callee);
    if (!m_savedRegisterStack.isEmpty())
        clobbered.exclude(m_savedRegisterStack.last());

    switch (callee) {
    case StubCallee::PreserveMostLeaf:
        m_recording.clobberedInline.merge(clobbered);
        return;
    case StubCallee::HostFunction:
    case StubCallee::CompiledCode:
        m_recording.hasUnknownEffects = true;
        [[fallthrough]];
    case StubCallee::Operation:
        m_recording.clobberedByCallees.merge(clobbered);
        m_recording.leavesStubs = true;
        return;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

void StubAssembler::recordCallee(PtrTag tag)
{
    switch (tag) {
    case OperationPtrTag:
        recordCallee(StubCallee::Operation);
        return;
    case HostFunctionPtrTag:
        recordCallee(StubCallee::HostFunction);
        return;
    case JITThunkPtrTag:
        RELEASE_ASSERT_NOT_REACHED();
    case JSEntryPtrTag:
    default:
        recordCallee(StubCallee::CompiledCode);
        return;
    }
}

void StubAssembler::recordFarJump(PtrTag tag)
{
    checkHasNoBorrowedFPRs();
    if (tag == NoPtrTag || tag == ExceptionHandlerPtrTag)
        return;
    RELEASE_ASSERT(m_savedRegisterStack.isEmpty());
    recordCallee(tag);
}

void StubAssembler::alignWhatStandsBehind(unsigned size)
{
    if constexpr (isX86_64())
        return;
    constexpr unsigned alignment = 16;
    while ((m_assembler.codeSize() + size) % alignment)
        emitPadding(*this);
}

void StubAssembler::align()
{
    alignWhatStandsBehind(0);
}

CCallHelpers::Call StubAssembler::call(GPRReg target, PtrTag tag)
{
    recordCallee(tag);
    return CCallHelpers::call(target, tag);
}

CCallHelpers::Call StubAssembler::call(Address target, PtrTag tag)
{
    recordCallee(tag);
#if CPU(X86_64)
    CCallHelpers::call(target, tag);
    return Call(m_assembler.label(), Call::None);
#else
    return CCallHelpers::call(target, tag);
#endif
}

void StubAssembler::farJump(GPRReg target, PtrTag tag)
{
    recordFarJump(tag);
    CCallHelpers::farJump(target, tag);
}

void StubAssembler::farJump(Address target, PtrTag tag)
{
    recordFarJump(tag);
    CCallHelpers::farJump(target, tag);
}

void StubAssembler::farJump(BaseIndex target, PtrTag tag)
{
    recordFarJump(tag);
    CCallHelpers::farJump(target, tag);
}

void StubAssembler::addReference(StubKey target, StubReference::Kind kind)
{
    if (!exists(target))
        crashWhileGenerating("it refers to a stub that does not exist"_s);
    RegisterSet savedAround;
    switch (kind) {
    case StubReference::Kind::Jump:
        if (!m_savedRegisterStack.isEmpty() && !neverReturns(target))
            crashWhileGenerating("it jumps to another stub out of a region that saves registers"_s);
        checkHasNoBorrowedFPRs();
        break;
    case StubReference::Kind::Call:
    case StubReference::Kind::PollAfterOperation:
    case StubReference::Kind::Address:
        if (!m_savedRegisterStack.isEmpty())
            savedAround = m_savedRegisterStack.last();
        break;
    case StubReference::Kind::ReturnedAddress:
        break;
    }
    m_recording.references.appendIfNotContains(StubReference { target, kind, savedAround });
}

void StubAssembler::emitStubCall(StubKey target, StubReference::Kind kind)
{
    addReference(target, kind);
    m_pendingCalls.append({ CCallHelpers::nearCall(), target });
}

void StubAssembler::callStub(StubKey target)
{
    emitStubCall(target);
}

static bool formOfJumpTargetKeepsResults(const StubSignature& target, const StubSignature& signature)
{
    for (Reg result : { signature.firstResult, signature.secondResult }) {
        if (!result || result.isGPR())
            continue;
        if (result != target.firstResult && result != target.secondResult)
            return false;
    }
    return true;
}

void StubAssembler::linkToStub(Jump jump, StubKey target)
{
    RELEASE_ASSERT(!m_boxesBooleanAtEveryReturn || target.family() == StubFamily::HandleException);
    if (callerKeepsNoFPRs() && target.callerFrame() == CallerFrame::HasFrame) {
        std::optional<StubKey> form = tryWithCallerFrame(target, m_key.callerFrame());
        if (form && formOfJumpTargetKeepsResults(signatureOf(target), m_signature))
            target = *form;
    }
    addReference(target, StubReference::Kind::Jump);
    m_pendingJumps.append({ jump, target });
}

void StubAssembler::linkToStub(JumpList& jumps, StubKey target)
{
    for (Jump jump : jumps.jumps())
        linkToStub(jump, target);
    jumps.clear();
}

void StubAssembler::loadStubAddressForComparison(StubKey target, GPRReg result)
{
    addReference(target, StubReference::Kind::Address);
    m_pendingStubAddresses.append({ movePCRelativeAddress(result, m_addressReach), target });
}

void StubAssembler::loadStubAddressForIndirectCall(StubKey target, GPRReg result)
{
    RELEASE_ASSERT(isValidIndirectCallTarget(target));
    loadStubAddressForComparison(target, result);
}

void StubAssembler::returnStubAddress(StubKey target)
{
    RELEASE_ASSERT(isValidIndirectCallTarget(target));
    addReference(target, StubReference::Kind::ReturnedAddress);
    m_pendingStubAddresses.append({ movePCRelativeAddress(result(), m_addressReach), target });
    returnToCaller();
}

void StubAssembler::loadLabelAddress(Label target, GPRReg result)
{
    m_pendingLabelAddresses.append({ movePCRelativeAddress(result, m_addressReach), target });
}

void StubAssembler::jumpThroughHandlerTable(BaseIndex tableEntry, std::span<const StubKey> handlers)
{
    for (StubKey handler : handlers) {
        RELEASE_ASSERT(isValidIndirectCallTarget(handler));
        addReference(handler, StubReference::Kind::Jump);
    }
    CCallHelpers::farJump(tableEntry, JITThunkPtrTag);
}

void StubAssembler::callThroughHandlerTable(BaseIndex tableEntry, std::span<const StubKey> handlers, GPRReg scratch)
{
    for (StubKey handler : handlers) {
        RELEASE_ASSERT(isValidIndirectCallTarget(handler));
        addReference(handler, StubReference::Kind::Call);
    }
    loadPtr(tableEntry, scratch);
    CCallHelpers::call(scratch, JITThunkPtrTag);
}

void StubAssembler::bindEntryBehindItsHead(StubKey entry)
{
    const StubSignature signature = signatureOf(entry);
    RELEASE_ASSERT(signature.filledOutOfResultInFront && !signature.filledOutOfResultInFrontOfBody);
    const size_t begin = m_assembler.codeSize();
    CCallHelpers::move(GPRInfo::returnValueGPR, signature.filledOutOfResultInFront.gpr());
    if (signature.movedIntoResultInFront)
        CCallHelpers::move(signature.movedIntoResultInFront.gpr(), GPRInfo::returnValueGPR);
    RELEASE_ASSERT(m_assembler.codeSize() - begin == sizeOfHeadOfStub(signature.movedIntoResultInFront ? entryInFrontOfStubThatDoesTwoMoves : entryInFrontOfStub));
    m_entriesBehindTheirHeads.append(entry);
    bindEntry(entry);
}

void StubAssembler::bindEntry(StubKey entry)
{
    bindEntryAt(entry, label());
    emitIndirectBranchTargetIfNeeded(entry);
}

void StubAssembler::emitIndirectBranchTargetIfNeeded(StubKey entry)
{
    switch (indirectEntryOf(entry)) {
    case IndirectEntry::None:
        return;
    case IndirectEntry::Call:
        return emitIndirectCallTarget();
    case IndirectEntry::Jump:
        return emitIndirectJumpTarget();
    }
}

IndirectEntry indirectEntryOf(StubKey entry)
{
    const StubFamily family = entry.family();
    auto isOneOf = [&](std::initializer_list<StubFamily> families) {
        return std::ranges::contains(families, family);
    };
    if (isOneOf({ StubFamily::Catch, StubFamily::RejectInFrame, StubFamily::RejectAwaitedCall }))
        return IndirectEntry::Jump;
    // The first is entered by a return, the others by the return from a signal handler.
    if (isOneOf({ StubFamily::ReturnFromArgumentListFrame, StubFamily::ThrowAtFault, StubFamily::PollAtLoop }))
        return IndirectEntry::None;
    switch (descriptorOf(family).linkage) {
    case StubLinkage::EnteredByRuntime:
    case StubLinkage::FrontEnd:
    case StubLinkage::Handler:
        return IndirectEntry::Call;
    case StubLinkage::CalledByCode:
    case StubLinkage::InternalEntry:
        break;
    }
    bool isReturnedByResolveCallValue = family == StubFamily::CallHostFunction
        || (isOneOf({ StubFamily::CallValue, StubFamily::CallValueFunctionOfEngine }) && entry.form() == static_cast<uint8_t>(CallPosition::Ordinary))
        || (family == StubFamily::CallInternalFunction && entry == callInternalFunction(CodeSpecializationKind::CodeForCall, entry.count()));
    bool hasAddressTaken = isReturnedByResolveCallValue
        || isOneOf({ StubFamily::CallValueWithCount, StubFamily::CallCellWithCount, StubFamily::StartModuleThatRunTimeNames, StubFamily::ResumeSteppedGenerator })
        || entry == stepGenerator(GeneratorStepCheck::None)
        || entry == regExpMatch(RegExpMatchResult::Record);
    return hasAddressTaken ? IndirectEntry::Call : IndirectEntry::None;
}

void StubAssembler::bindEntryAt(StubKey entry, Label location)
{
    if (!exists(entry) || bodyOf(entry) != m_key)
        crashWhileGenerating("it binds an entry of another body"_s);
    if (!m_entryLabels.add(entry.bits(), location).isNewEntry)
        crashWhileGenerating("an entry is bound twice"_s);
    m_boundEntries.append({ entry, location });
    m_recording.entries.append(entry);
}

CCallHelpers::Label StubAssembler::bindReturnLabel(StubFrameKind kind)
{
    RELEASE_ASSERT(kind != StubFrameKind::Plain);
    Label location = label();
    m_boundReturnLabels.append({ location, kind });
    m_recording.returnLabels.append(kind);
    return location;
}

void StubAssembler::loadCallerReturnAddress(unsigned bytesPushed, GPRReg result)
{
#if CPU(X86_64)
    loadPtr(Address(stackPointerRegister, bytesPushed), result);
#else
    UNUSED_PARAM(bytesPushed);
    move(linkRegister, result);
#endif
}

void StubAssembler::jumpToResumeAddress(GPRReg asStored, GPRReg savedFrame)
{
#if ENABLE(RETURN_ADDRESS_SIGNING)
    recordFarJump(JSEntryPtrTag);
    emitJumpToResumeAddress(*this, asStored, savedFrame);
#else
    UNUSED_PARAM(savedFrame);
    farJump(asStored, JSEntryPtrTag);
#endif
}

void StubAssembler::returnToCaller()
{
    RELEASE_ASSERT(m_savedRegisterStack.isEmpty());
    checkHasNoBorrowedFPRs();
    RELEASE_ASSERT(!isARM64() || key().callerFrame() != CallerFrame::Frameless);
    if (m_stubBehindEveryReturn == valueIsTruthy()) {
        const GPRReg value = signatureOf(valueIsTruthy()).operands[0].gpr();
        linkToStub(branch64(Above, value, TrustedImm32(JSValue::ValueUndefined)), largeValueIsTruthy());
        std::optional<StubKey> stub = std::exchange(m_stubBehindEveryReturn, std::nullopt);
        returnFlagsTest32(value, TrustedImm32(1));
        m_stubBehindEveryReturn = stub;
        return;
    }
    if (m_stubBehindEveryReturn) {
        jumpToStub(*m_stubBehindEveryReturn);
        return;
    }
    if (m_boxesBooleanAtEveryReturn)
        or32(TrustedImm32(JSValue::ValueFalse), result());
    ret();
}

void StubAssembler::testOnFlags32(GPRReg reg)
{
#if CPU(X86_64)
    m_assembler.testl_rr(reg, reg);
#else
    m_assembler.tst<32>(reg, reg);
#endif
}

void StubAssembler::returnSmallValueToCaller()
{
    if (m_stubBehindEveryReturn != valueIsTruthy()) {
        returnToCaller();
        return;
    }
    std::optional<StubKey> stub = std::exchange(m_stubBehindEveryReturn, std::nullopt);
    returnFlagsTest32(signatureOf(valueIsTruthy()).operands[0].gpr(), TrustedImm32(1));
    m_stubBehindEveryReturn = stub;
}

void StubAssembler::returnInt32ToCaller()
{
    if (m_stubBehindEveryReturn != valueIsTruthy()) {
        returnToCaller();
        return;
    }
    std::optional<StubKey> stub = std::exchange(m_stubBehindEveryReturn, std::nullopt);
    returnFlagsTest32(signatureOf(valueIsTruthy()).operands[0].gpr());
    m_stubBehindEveryReturn = stub;
}

void StubAssembler::returnLargeValueToCaller()
{
    if (m_stubBehindEveryReturn != valueIsTruthy()) {
        returnToCaller();
        return;
    }
    RELEASE_ASSERT(m_savedRegisterStack.isEmpty());
    checkHasNoBorrowedFPRs();
    jumpToStub(largeValueIsTruthy());
}

void StubAssembler::returnFlags32(RelationalCondition, GPRReg left, GPRReg right)
{
    compareOnFlags32(left, right);
    returnToCaller();
}

void StubAssembler::returnFlags32(RelationalCondition, GPRReg left, TrustedImm32 right)
{
    compareOnFlags32(left, right);
    returnToCaller();
}

void StubAssembler::returnFlags64(RelationalCondition, GPRReg left, GPRReg right)
{
    compareOnFlags64(left, right);
    returnToCaller();
}

void StubAssembler::returnFlagsTest32(GPRReg reg, TrustedImm32 mask)
{
    test32(m_signature.trueCondition, reg, mask);
    returnToCaller();
}

void StubAssembler::returnFlagsConstant(bool value)
{
    if (value == (m_signature.trueCondition == Zero))
        compareOnFlags64(instanceGPR, instanceGPR);
    else {
#if CPU(X86_64)
        m_assembler.testq_rr(instanceGPR, instanceGPR);
#else
        m_assembler.tst<64>(instanceGPR, instanceGPR);
#endif
    }
    returnToCaller();
}

void StubAssembler::jumpToExceptionHandler()
{
    if (key().callerFrame() == CallerFrame::StubFrame)
        emitFunctionEpilogue();
    jumpToStub(handleException(false));
}

CCallHelpers::Address StubAssembler::limitOfTailCallsByValue()
{
    return Address(instanceGPR, AOT_INSTANCE_OFFSET(callsByValue.limit) + StackManager::Mirror::offsetOfTrapAwareSoftStackLimit());
}

CCallHelpers::Address StubAssembler::softStackLimitWord()
{
    return Address(instanceGPR, AOT_INSTANCE_OFFSET(stackMirror) + StackManager::Mirror::offsetOfSoftStackLimit());
}

CCallHelpers::Address StubAssembler::trapAwareSoftStackLimitWord()
{
    return Address(instanceGPR, AOT_INSTANCE_OFFSET(stackMirror) + StackManager::Mirror::offsetOfTrapAwareSoftStackLimit());
}

void StubAssembler::checkStackBeforeEntering()
{
    pollIfBelow(trapAwareSoftStackLimitWord(), pollBeforeEntering(PollBeforeEnteringForm::Plain));
}

void StubAssembler::pollBeforeReturningFromNativeCode()
{
    if (key().callerFrame() == CallerFrame::StubFrame)
        return;
    Jump mayHavePendingTrap = branchPtr(Below, stackPointerRegister, trapAwareSoftStackLimitWord());
    Label afterPoll = label();
    addOutOfLinePart([mayHavePendingTrap, afterPoll](StubAssembler& jit) {
        mayHavePendingTrap.link(&jit);
        jit.branchPtr(Below, stackPointerRegister, softStackLimitWord()).linkTo(afterPoll, &jit);
        jit.pollAtStubEntry(pollBeforeEntering(PollBeforeEnteringForm::Plain));
        jit.jump().linkTo(afterPoll, &jit);
    });
}

CCallHelpers::Address StubAssembler::pollIsDueWord()
{
    return Address(instanceGPR, AOT_INSTANCE_OFFSET(pollIsDue));
}

CCallHelpers::Jump StubAssembler::branchIfNonZeroOrPollIsDue(GPRReg value, GPRReg scratch)
{
#if CPU(X86_64)
    UNUSED_PARAM(scratch);
    or64(pollIsDueWord(), value);
    return Jump(m_assembler.jCC(x86Condition(NonZero)));
#else
    loadPtr(pollIsDueWord(), scratch);
    or64(scratch, value);
    return branchTestPtr(NonZero, value);
#endif
}

void StubAssembler::pollBeforeReturningFromOperation(Label afterPoll)
{
    branchPtr(Below, stackPointerRegister, softStackLimitWord()).linkTo(afterPoll, this);
    pollAtStubEntry(pollBeforeEntering(PollBeforeEnteringForm::Plain), StubReference::Kind::PollAfterOperation);
    jump().linkTo(afterPoll, this);
}

void StubAssembler::checkStackBeforeEntering(GPRReg endOfFrame)
{
    Jump mayNotFit = branchPtr(Below, endOfFrame, trapAwareSoftStackLimitWord());
    Label afterCheck = label();
    addOutOfLinePart([mayNotFit, afterCheck, endOfFrame](StubAssembler& jit) {
        mayNotFit.link(&jit);
        jit.linkToStub(jit.branchPtr(Below, endOfFrame, softStackLimitWord()), throwStackOverflow());
        jit.pollAtStubEntry(pollBeforeEntering(PollBeforeEnteringForm::Plain));
        jit.jump().linkTo(afterCheck, &jit);
    });
}

void StubAssembler::checkStackBeforeEnteringCallee()
{
    if (m_callPosition == CallPosition::Ordinary) {
        checkStackBeforeEntering();
        return;
    }
    pollIfBelow(limitOfTailCallsByValue(), pollBeforeEntering(PollBeforeEnteringForm::FunctionObject));
}

void StubAssembler::pollIfBelow(Address limit, StubKey poll)
{
    Jump doesNotFit = branchPtr(Below, stackPointerRegister, limit);
    Label afterCheck = label();
    addOutOfLinePart([doesNotFit, afterCheck, poll](StubAssembler& jit) {
        doesNotFit.link(&jit);
        jit.pollAtStubEntry(poll);
        jit.jump().linkTo(afterCheck, &jit);
    });
}

void StubAssembler::pollAtStubEntry(StubKey poll, StubReference::Kind kind)
{
#if CPU(ARM64)
    move(linkRegister, ARM64Registers::x16);
#endif
    emitStubCall(poll, kind);
#if CPU(X86_64)
    bindReturnLabel(StubFrameKind::AtStubEntry);
#endif
}

void StubAssembler::pollBeforeCall(Label returnSite)
{
#if ENABLE(RETURN_ADDRESS_SIGNING)
    move(stackPointerRegister, getCachedDataTempRegisterIDAndInvalidate());
    m_pendingLabelAddresses.append({ moveSignedPCRelativeAddress(m_addressReach), returnSite });
    move(memoryTempRegister, ARM64Registers::x16);
    emitStubCall(pollBeforeEntering(PollBeforeEnteringForm::Plain));
#elif CPU(ARM64)
    loadLabelAddress(returnSite, ARM64Registers::x16);
    emitStubCall(pollBeforeEntering(PollBeforeEnteringForm::Plain));
#else
    loadLabelAddress(returnSite, s_scratchRegister);
    push(s_scratchRegister);
    pollAtStubEntry(pollBeforeEntering(PollBeforeEnteringForm::Plain));
    addPtr(TrustedImm32(sizeof(void*)), stackPointerRegister);
#endif
}

CCallHelpers::Label StubAssembler::labelOf(StubKey entry) const
{
    auto iterator = m_entryLabels.find(entry.bits());
    RELEASE_ASSERT(iterator != m_entryLabels.end());
    return iterator->value;
}

void StubAssembler::linkJumpsBetweenStubs()
{
    for (const PendingJump& pending : m_pendingJumps)
        pending.jump.linkTo(labelOf(pending.target), this);
    m_pendingJumps.clear();
}

bool StubAssembler::linkCallsAndAddresses(LinkBuffer& linkBuffer)
{
    for (const PendingCall& pending : m_pendingCalls)
        linkBuffer.link<JITThunkPtrTag>(pending.call, linkBuffer.locationOf<JITThunkPtrTag>(labelOf(pending.target)));
    RelocationKind addressKind = addressKindFor(m_addressReach);
    bool isInReach = true;
    for (const PendingStubAddress& pending : m_pendingStubAddresses)
        isInReach &= linkBuffer.link(pending.site, addressKind, labelOf(pending.target));
    for (const PendingLabelAddress& pending : m_pendingLabelAddresses)
        isInReach &= linkBuffer.link(pending.site, addressKind, pending.target);
    return isInReach;
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
