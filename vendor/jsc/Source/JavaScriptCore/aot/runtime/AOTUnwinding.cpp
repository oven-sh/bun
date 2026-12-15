/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTUnwinding.h"

#if ENABLE(AOT)

#include "AOTCallSiteTable.h"
#include "AOTCompiledCaller.h"
#include "AOTGenerator.h"
#include "AOTHost.h"
#include "AOTImage.h"
#include "AOTInstance.h"
#include "AOTInstanceLayout.h"
#include "AOTPoisonedCell.h"
#include "AOTRuntimeReporter.h"
#include "AOTSavedFrame.h"
#include "AOTStackTrace.h"
#include "AOTState.h"
#include "AOTStubEntrypoints.h"
#include "AOTStubFrames.h"
#include "AOTStubsCallFrames.h"
#include "AOTStubsExceptions.h"
#include "CallFrame.h"
#include "DeferGCInlines.h"
#include "ErrorInstance.h"
#include "HandlerInfo.h"
#include "Interpreter.h"
#include "JITExceptions.h"
#include "JSCPtrTag.h"
#include "LLIntExceptions.h"
#include "OwedOutOfMemoryError.h"
#include "Reg.h"
#include "RegisterSet.h"
#include "ThrowScope.h"
#include "TopExceptionScope.h"
#include "VM.h"
#include "VMEntryRecord.h"
#include <wtf/MathExtras.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::AOT {

static CompiledHandlerKind kindOf(HandlerType type)
{
    switch (type) {
    case HandlerType::Catch:
    case HandlerType::SynthesizedCatch:
        return CompiledHandlerKind::Catch;
    case HandlerType::Finally:
    case HandlerType::SynthesizedFinally:
        return CompiledHandlerKind::Finally;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static bool letsThrowPass(StubFrameKind kind)
{
    switch (kind) {
    case StubFrameKind::Plain:
    case StubFrameKind::ReturnsAfterOperation:
    case StubFrameKind::EngineCallee:
    case StubFrameKind::HostCall:
    case StubFrameKind::GeneratorBody:
    case StubFrameKind::ArgumentList:
    case StubFrameKind::FirstOfTwoReads:
    case StubFrameKind::MethodRead:
    case StubFrameKind::BelowSpilledArguments:
    case StubFrameKind::PlainFunctionConstruct:
    case StubFrameKind::PlainFunctionConstructMakesThis:
    case StubFrameKind::AtStubEntry:
    case StubFrameKind::ModuleStart:
        return true;
    case StubFrameKind::Adapter:
    case StubFrameKind::ConstructAdapter:
    case StubFrameKind::ConstructAdapterMakesThis:
    case StubFrameKind::SavedFrameAdapter:
    case StubFrameKind::HandlerOfJob:
    case StubFrameKind::AsyncGeneratorBody:
    case StubFrameKind::InHostCallFrame:
        return false;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static ALWAYS_INLINE uint64_t& wordOfModuleStartFrame(CallFrame* frameOfStart, ptrdiff_t offset)
{
    return *reinterpret_cast<uint64_t*>(reinterpret_cast<char*>(frameOfStart) + offset);
}

static ALWAYS_INLINE bool abandonsModuleOnThrow(CallFrame* frameOfStart)
{
    return wordOfModuleStartFrame(frameOfStart, ModuleStartFrame::offsetOfModuleToAbandon);
}

static const int8_t* bufferSlotsByRegisterIndex()
{
    static const int8_t* const slots = RegisterSet::vmCalleeSaveBufferSlotsByRegIndex().data();
    return slots;
}

static ALWAYS_INLINE void copyFrameSavedRegisters(VMEntryRecord& record, const int8_t* bufferSlots, CallFrame* callFrame, const ImageFrame& imageFrame)
{
    const CPURegister* slot = reinterpret_cast<const CPURegister*>(callFrame->registers()) - imageFrame.startOfCalleeSaves();
    for (uint64_t mask = ImageFrame::unpackRegisters(imageFrame.calleeSaveRegisters); mask; mask &= mask - 1, ++slot) {
        int8_t bufferSlot = bufferSlots[WTF::ctz(mask)];
        ASSERT(bufferSlot >= 0);
        record.calleeSaveRegistersBuffer[bufferSlot] = *slot;
    }
}

static void copyStubSavedRegisters(VMEntryRecord& record, const int8_t* bufferSlots, CallFrame* stubFrame, std::span<const AdapterFrame::SavedRegister> savedRegisters)
{
    for (auto saved : savedRegisters) {
        int8_t bufferSlot = bufferSlots[Reg(saved.reg).index()];
        RELEASE_ASSERT(bufferSlot >= 0);
        record.calleeSaveRegistersBuffer[bufferSlot] = *reinterpret_cast<const CPURegister*>(reinterpret_cast<const char*>(stubFrame) + saved.offset);
    }
}

static ALWAYS_INLINE void finishAtHandler(CompiledUnwindResult& result, Instance& instance, const CompiledHandler& handler, unsigned frameSize)
{
    instance.runtime.exceptions.stackPointerOfHandler = reinterpret_cast<char*>(handler.callFrame) - frameSize;
    result.status = CompiledUnwindStatus::FoundHandler;
    result.handler = handler;
}

static void finishInRejectingStub(CompiledUnwindResult& result, Instance& instance, CallFrame* callFrame, const ImageFrame& frame)
{
    bool liesBelowSpilledArguments = frame.liesBelowSpilledArguments();
    void* code = Image::current()->frequentStub(liesBelowSpilledArguments ? Image::FrequentStub::RejectInFrameBelowSpilledArguments : Image::FrequentStub::RejectInFrame, [&] {
        return addressOfStubInCurrentImage(rejectInFrame(liesBelowSpilledArguments));
    });
    finishAtHandler(result, instance, { callFrame, code, CompiledHandlerKind::RejectPromise, callFrame }, frame.frameSizeInBytes());
}

static void finishInAwaitedCall(CompiledUnwindResult& result, Instance& instance, CallFrame* callFrame, const ReturnSiteInRun& place, const ImageFrame& frame)
{
    void* code = Image::current()->frequentStub(Image::FrequentStub::RejectAwaitedCall, [&] {
        return addressOfStubInCurrentImage(rejectAwaitedCall());
    });
    finishAtHandler(result, instance, { callFrame, code, CompiledHandlerKind::RejectPromise, callFrame }, frame.frameSizeInBytes());
    ExceptionWords& exceptions = instance.runtime.exceptions;
#if ENABLE(RETURN_ADDRESS_SIGNING)
    exceptions.returnAddressOfAwaitedCall = resignReturnAddress(place.rawPC, callerStackPointer(place.callee), exceptions.stackPointerOfHandler);
#else
    exceptions.returnAddressOfAwaitedCall = place.rawPC;
#endif
}

// The address decides which handler runs, so it has to be one that the callee could have returned to.
class AuthenticatedReturnAddress {
public:
    ALWAYS_INLINE explicit AuthenticatedReturnAddress(const ReturnSiteInRun& place)
#if ENABLE(RETURN_ADDRESS_SIGNING)
        : m_address(authenticateReturnAddress(place.rawPC, callerStackPointer(place.callee)))
#else
        : m_address(removeCodePtrTag(place.rawPC))
#endif
    {
    }

    const void* address() const { return m_address; }

private:
    const void* m_address;
};

static CompiledFrameExit leaveRunAt(CallFrame* outermostFrame, EntryFrame* entryFrame)
{
    EntryFrame* entryFrameOfRun = entryFrame;
    void* returnPC = outermostFrame->rawReturnPC();
    CallFrame* callerFrame = outermostFrame->callerFrame(entryFrame);
    if (entryFrame != entryFrameOfRun)
        return { callerFrame, nullptr, entryFrame, true, nullptr };
    return { callerFrame, returnPC, entryFrame, false, outermostFrame };
}

static NEVER_INLINE Instance* findInstanceOfRun(VM& vm, const ReturnSiteInRun& site, EntryFrame* entryFrame)
{
    if (Instance* known = CompiledFrameIterator::knownInstanceOfRun(vm.aotState(), entryFrame, site.framePointer))
        return known;
    auto frames = CompiledFrameIterator::tryCreate(vm, site.framePointer, site.rawPC, entryFrame, CompiledFrameIterator::OperationState::MayNotHaveCalled, site.stackPointer);
    return frames && !frames->isAtEnd() ? frames->instance() : nullptr;
}

static void finishAtEndOfRun(CompiledUnwindResult& result, Instance* instance, CallFrame* leftFrame, ImageFrame leftImageFrame, VMEntryRecord& record, const int8_t* bufferSlots, bool isTermination)
{
    if (result.runEnd.resumesSavedFrame && leftFrame && !isTermination) {
        finishInRejectingStub(result, *instance, leftFrame, leftImageFrame);
        return;
    }

    if (result.runEnd.adapterFrame) {
        copyStubSavedRegisters(record, bufferSlots, result.runEnd.adapterFrame, AdapterFrame::savedRegisters);
        if (leftFrame && std::bit_cast<uintptr_t>(instance->coroutines.resumableFrame) < std::bit_cast<uintptr_t>(result.runEnd.adapterFrame))
            instance->coroutines.resumableFrame = nullptr;
    }

    result.hasLeftRun = true;
    result.status = result.exit.crossedEntryFrame ? CompiledUnwindStatus::ReachedEntryFrame : CompiledUnwindStatus::LeftCompiledCode;
}

static ALWAYS_INLINE CompiledUnwindResult unwindFramesOfRun(VM& vm, const ReturnSiteInRun& start, EntryFrame* entryFrame, VMEntryRecord& record, bool isTermination, CallFrame* asyncGeneratorBodyFrameLeft, Instance* instance)
{
    CompiledUnwindResult result;
    if (static_cast<void*>(start.framePointer) == entryFrame)
        return result;

    const VMState& state = vm.aotState();
    const Image& image = *state.image;
    CallSiteCache& cache = *state.callSiteCache;
    const int8_t* bufferSlots = bufferSlotsByRegisterIndex();
    if (!instance) {
        instance = state.onlyInstance;
        if (!instance) [[unlikely]]
            instance = findInstanceOfRun(vm, start, entryFrame);
    }
    ReturnSiteInRun place = start;
    CallFrame* leftFrame = nullptr;
    ImageFrame leftImageFrame { };

    for (;;) {
        const AuthenticatedReturnAddress authenticated(place);
        const void* pc = authenticated.address();
        const CallSiteCache::Entry* site = cache.find(pc);
        if (!site) [[unlikely]]
            site = place.callee == start.callee ? cache.resolve(image, pc) : resolveReturnAddressInRun(cache, image, pc, place.callee);
        if (!site || (site->isStubReturnSite() && site->stubFrameKind == StubFrameKind::InHostCallFrame)) [[unlikely]] {
            if (place.callee == start.callee)
                return result;
            result.exit = { place.framePointer, place.rawPC, entryFrame, false, place.callee };
            break;
        }

        CallFrame* callFrame = frameAtReturnSite(site->frame, place.stackPointer, place.framePointer);
        if (!site->isStubReturnSite()) [[likely]] {
            if (!isTermination) [[likely]] {
                if (asyncGeneratorBodyFrameLeft) [[unlikely]] {
                    finishInRejectingStub(result, *instance, asyncGeneratorBodyFrameLeft, asyncGeneratorBodyFrameLeft == leftFrame ? leftImageFrame : ImageFrame { });
                    return result;
                }
                if (site->site.isAwaited() && leftFrame) [[unlikely]] {
                    finishInAwaitedCall(result, *instance, callFrame, place, site->frame);
                    return result;
                }
                if (const HandlerRecord* handler = site->exceptionHandler(image, cache)) {
                    void* code = const_cast<uint8_t*>(image.codeOf(site->code.index())) + handler->codeOffset(authenticated);
                    finishAtHandler(result, *instance, { callFrame, code, kindOf(handler->type()), place.framePointer }, site->frame.frameSizeInBytes());
                    result.siteOfHandler = place;
                    return result;
                }
                if (site->rejectsOnThrow) [[unlikely]] {
                    copyFrameSavedRegisters(record, bufferSlots, callFrame, site->frame);
                    finishInRejectingStub(result, *instance, callFrame, site->frame);
                    return result;
                }
            }
            copyFrameSavedRegisters(record, bufferSlots, callFrame, site->frame);
            leftFrame = callFrame;
            leftImageFrame = site->frame;
        } else {
            switch (site->stubFrameKind) {
            case StubFrameKind::InHostCallFrame:
                RELEASE_ASSERT_NOT_REACHED();
            case StubFrameKind::Plain:
            case StubFrameKind::ReturnsAfterOperation:
            case StubFrameKind::ArgumentList:
            case StubFrameKind::HostCall:
            case StubFrameKind::FirstOfTwoReads:
            case StubFrameKind::MethodRead:
            case StubFrameKind::BelowSpilledArguments:
            case StubFrameKind::PlainFunctionConstruct:
            case StubFrameKind::PlainFunctionConstructMakesThis:
            case StubFrameKind::AtStubEntry:
                break;
            case StubFrameKind::ModuleStart:
                if (!isTermination && abandonsModuleOnThrow(callFrame)) {
                    wordOfModuleStartFrame(callFrame, ModuleStartFrame::offsetOfNextStep) |= ModuleStartFrame::hasThrownBit;
                    finishAtHandler(result, *instance, { callFrame, const_cast<void*>(pc), CompiledHandlerKind::Finally, callFrame }, ModuleStartFrame::size);
                    result.siteOfHandler = place;
                    return result;
                }
                break;
            case StubFrameKind::GeneratorBody:
                if (!isTermination)
                    completeGeneratorLeftByThrow(callFrame);
                break;
            case StubFrameKind::AsyncGeneratorBody:
                asyncGeneratorBodyFrameLeft = place.callee;
                break;
            case StubFrameKind::EngineCallee:
                copyStubSavedRegisters(record, bufferSlots, callFrame, EngineCalleeFrame::savedRegisters);
                break;
            case StubFrameKind::Adapter:
            case StubFrameKind::ConstructAdapter:
            case StubFrameKind::ConstructAdapterMakesThis:
            case StubFrameKind::HandlerOfJob:
            case StubFrameKind::SavedFrameAdapter:
                result.runEnd = { callFrame, isConstructAdapterFrame(site->stubFrameKind), site->stubFrameKind == StubFrameKind::SavedFrameAdapter, site->stubFrameKind == StubFrameKind::HandlerOfJob };
                result.exit = leaveRunAt(callFrame, entryFrame);
                finishAtEndOfRun(result, instance, leftFrame, leftImageFrame, record, bufferSlots, isTermination);
                return result;
            }
        }

        if (site->frame.hasFrameRecord()) {
            if (callFrame->callerFrameOrEntryFrame() == entryFrame) [[unlikely]] {
                result.exit = leaveRunAt(callFrame, entryFrame);
                break;
            }
            place.framePointer = callFrame->callerFrame();
        }
        place.stackPointer = callerStackPointer(callFrame, bytesAboveReturnAddressOf(*site));
        place.rawPC = callFrame->rawReturnPC();
        place.callee = callFrame;
    }
    finishAtEndOfRun(result, instance, leftFrame, leftImageFrame, record, bufferSlots, isTermination);
    return result;
}

static NEVER_INLINE void poisonBorrowedCellsOnUnwind(VM& vm, const CompiledUnwindResult& result)
{
    bool isCaught = result.status == CompiledUnwindStatus::FoundHandler;
    countEvent(vm, RuntimeCounterID::CellsPoisoned, PoisonedCell::poisonCellsLentBelow(vm, isCaught ? result.handler.framePointer : result.exit.callFrame, isCaught));
}

CompiledUnwindResult unwindRun(VM& vm, const ReturnSiteInRun& start, EntryFrame* entryFrame, VMEntryRecord& record, bool isTermination, CallFrame* asyncGeneratorBodyFrameLeft)
{
    CompiledUnwindResult result = unwindFramesOfRun(vm, start, entryFrame, record, isTermination, asyncGeneratorBodyFrameLeft, nullptr);
    if (PoisonedCell::someCellIsLent()) [[unlikely]]
        poisonBorrowedCellsOnUnwind(vm, result);
    return result;
}

CompiledUnwindResult unwindRunOfThrow(VM& vm, Instance& instanceThatThrows, const ReturnSiteInRun& start, EntryFrame* entryFrame, VMEntryRecord& record)
{
    CompiledUnwindResult result = unwindFramesOfRun(vm, start, entryFrame, record, false, nullptr, &instanceThatThrows);
    if (PoisonedCell::someCellIsLent()) [[unlikely]]
        poisonBorrowedCellsOnUnwind(vm, result);
    return result;
}

CompiledUnwindResult unwindCompiledFrames(VM& vm, const CompiledFrameIterator& frames, VMEntryRecord& record, bool isTermination)
{
    const int8_t* bufferSlots = bufferSlotsByRegisterIndex();
    if (CallFrame* stubFrame = frames.generatorStubFrameLeft(); stubFrame && !isTermination)
        completeGeneratorLeftByThrow(stubFrame);
    if (CallFrame* stubFrame = frames.engineCalleeStubFrameLeft())
        copyStubSavedRegisters(record, bufferSlots, stubFrame, EngineCalleeFrame::savedRegisters);
    if (frames.isAtEnd()) {
        CompiledUnwindResult result;
        result.runEnd = frames.runEnd();
        result.exit = frames.exit();
        finishAtEndOfRun(result, nullptr, nullptr, { }, record, bufferSlots, isTermination);
        return result;
    }
    CallFrame* asyncGeneratorBodyFrameLeft = frames.asyncGeneratorStubFrameLeft() ? frames.asyncGeneratorBodyFrameLeft() : nullptr;
    RELEASE_ASSERT(!frames.asyncGeneratorStubFrameLeft() || asyncGeneratorBodyFrameLeft);
    return unwindRun(vm, { frames.rawReturnAddress(), frames.stackPointer(), frames.framePointer(), frames.recordOfReturnAddress() }, frames.entryFrame(), record, isTermination, asyncGeneratorBodyFrameLeft);
}

void unwindBeyondCompiledFrames(VM& vm, CallFrame* frameRecord, CompiledUnwindStatus status)
{
    switch (status) {
    case CompiledUnwindStatus::FoundHandler:
        break;
    case CompiledUnwindStatus::LeftCompiledCode:
        genericUnwind(vm, frameRecord);
        return;
    case CompiledUnwindStatus::ReachedEntryFrame:
        vm.callFrameForCatch = frameRecord;
        vm.targetMachinePCForThrow = LLInt::handleUncaughtException(vm).code().taggedPtr();
        vm.targetMachinePCAfterCatch = nullptr;
        vm.targetInterpreterPCForThrow = { static_cast<JSInstruction*>(nullptr) };
        vm.targetInterpreterMetadataPCForThrow = 0;
        vm.targetTryDepthForThrow = 0;
        return;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static bool findCatchInRun(CompiledFrameIterator& frames)
{
    Instance* instance = nullptr;
    CallFrame* lastFrame = nullptr;
    for (unsigned remainingFrames = Options::exceptionStackTraceLimit(); !frames.isAtEnd(); frames.advanceToCallerMachineFrame(), --remainingFrames) {
        if (!remainingFrames)
            return false;
        if (frames.asyncGeneratorStubFrameLeft())
            return true;
        const auto& site = frames.callSite();
        const HandlerRecord* handler = frames.exceptionHandler();
        if (handler && kindOf(handler->type()) == CompiledHandlerKind::Catch)
            return true;
        if (site.rejectsOnThrow || site.site.isAwaited())
            return true;
        instance = frames.instance();
        lastFrame = frames.machineFrame();
    }
    if (!lastFrame || !frames.runEnd().resumesSavedFrame)
        return false;
    SavedFrame* saved = SavedFrame::forFrame(*instance, std::bit_cast<const uint64_t*>(lastFrame));
    return !saved || saved->kind() == CoroutineKind::AsyncFunction;
}

bool isCaughtByCompiledCode(VM&, CompiledFrameIterator frames)
{
    return findCatchInRun(frames);
}

enum class HandlerSearch : uint8_t { Nearest, NearestThatEndsThrow, NearestThatSeesValue };

template<HandlerSearch search>
static ALWAYS_INLINE std::optional<HandlerType> findHandlerInRun(VM& vm, CallFrame* callee, void* stackPointer, void* framePointer, EntryFrame* entryFrame, std::optional<HandlerType>* nearest = nullptr)
{
    const VMState& state = vm.aotState();
    CallSiteCache& cache = *state.callSiteCache;
    CallFrame* first = callee;
    unsigned remainingFrames = search == HandlerSearch::NearestThatEndsThrow ? Options::exceptionStackTraceLimit() : 0;
    while (framePointer != entryFrame) {
        const void* pc = callee->returnPCForInspection();
        const CallSiteCache::Entry* site = cache.find(pc);
        if (!site) [[unlikely]]
            site = cache.resolve(*state.image, pc);
        if (!site) {
            if (callee != first)
                checkReturnAddressInRun(*state.image, callee->returnPCForInspection(), callee);
            return std::nullopt;
        }
        if (site->isStubReturnSite()) {
            if (!letsThrowPass(site->stubFrameKind))
                return std::nullopt;
            // A module keeps what its body throws.
            if (search == HandlerSearch::NearestThatSeesValue && site->stubFrameKind == StubFrameKind::ModuleStart)
                return std::nullopt;
            if (search == HandlerSearch::Nearest && site->stubFrameKind == StubFrameKind::ModuleStart && abandonsModuleOnThrow(static_cast<CallFrame*>(framePointer)))
                return HandlerType::Finally;
        } else {
            if (site->site.isAwaited())
                return HandlerType::Catch;
            const HandlerRecord* handler = site->exceptionHandler(*state.image, cache);
            bool passesOver = handler && (search == HandlerSearch::NearestThatEndsThrow ? kindOf(handler->type()) == CompiledHandlerKind::Finally : search == HandlerSearch::NearestThatSeesValue && handler->type() == HandlerType::SynthesizedFinally);
            if (passesOver && nearest && !*nearest)
                *nearest = handler->type();
            if (handler && !passesOver)
                return handler->type();
            if (site->rejectsOnThrow)
                return HandlerType::Catch;
            if (search == HandlerSearch::NearestThatEndsThrow && !--remainingFrames)
                return std::nullopt;
        }
        callee = frameAtReturnSite(site->frame, stackPointer, static_cast<CallFrame*>(framePointer));
        stackPointer = callerStackPointer(callee, bytesAboveReturnAddressOf(*site));
        if (site->frame.hasFrameRecord())
            framePointer = callee->callerFrameOrEntryFrame();
    }
    return std::nullopt;
}

template<HandlerSearch search>
static ALWAYS_INLINE std::optional<HandlerType> findHandlerAbove(VM& vm, CallFrame* stubFrame, std::optional<HandlerType>* nearest = nullptr)
{
    EntryFrame* entryFrame = vm.topEntryFrame;
    if (stubFrame->callerFrameOrEntryFrame() == entryFrame && !isOperationFrameRecord(vm, stubFrame)) {
        if (stubFrame->isNativeCalleeFrame() || stubFrame->codeBlock())
            return std::nullopt;
        VMEntryRecord* entry = vmEntryRecord(entryFrame);
        stubFrame = entry->prevTopCallFrame();
        if (!isOperationFrameRecord(vm, stubFrame))
            return std::nullopt;
        entryFrame = entry->prevTopEntryFrame();
    }
    return findHandlerInRun<search>(vm, stubFrame, callerStackPointer(stubFrame), stubFrame->callerFrameOrEntryFrame(), entryFrame, nearest);
}

std::optional<HandlerType> findNearestHandler(VM& vm, CallFrame* stubFrame)
{
    return findHandlerAbove<HandlerSearch::Nearest>(vm, stubFrame);
}

bool noHandlerSeesValue(VM& vm, const Instance&, CallFrame* stubFrame)
{
    return findHandlerAbove<HandlerSearch::NearestThatSeesValue>(vm, stubFrame) == HandlerType::SynthesizedCatch;
}

std::optional<HandlerType> takeFoundHandler(VM& vm)
{
    VMState& state = vm.aotState();
    CallFrame* frame = std::exchange(state.frameWithFoundHandler, nullptr);
    return frame && frame == vm.topCallFrame ? std::optional(state.foundHandler) : std::nullopt;
}

bool tryThrowWithoutError(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    Instance* instance = globalObject->aotInstance();
    if (!instance || !vm.topCallFrame || needsExceptionForEveryThrow(*instance))
        return false;
    std::optional<HandlerType> nearest;
    std::optional<HandlerType> found = findHandlerAbove<HandlerSearch::NearestThatSeesValue>(vm, vm.topCallFrame, &nearest);
    if (found != HandlerType::SynthesizedCatch) {
        if (!nearest)
            nearest = found;
        if (nearest) {
            VMState& state = vm.aotState();
            state.frameWithFoundHandler = vm.topCallFrame;
            state.foundHandler = *nearest;
        }
        return false;
    }
    auto scope = DECLARE_THROW_SCOPE(vm);
    throwException(globalObject, scope, Exception::create(vm, jsUndefined(), Exception::StackCaptureAction::DoNotCaptureStack));
    return true;
}

bool isCaughtAboveCleanup(VM& vm, const ReturnSiteInRun& siteOfCleanup)
{
    if (findHandlerInRun<HandlerSearch::NearestThatEndsThrow>(vm, siteOfCleanup.callee, siteOfCleanup.stackPointer, siteOfCleanup.framePointer, vm.topEntryFrame))
        return true;
    auto frames = CompiledFrameIterator::tryCreate(vm, siteOfCleanup.framePointer, siteOfCleanup.rawPC, vm.topEntryFrame, CompiledFrameIterator::OperationState::MayNotHaveCalled, siteOfCleanup.stackPointer);
    return frames && findCatchInRun(*frames);
}

bool beginsInTopCompiledFrame(VM& vm, const ReturnAddressTrace& trace)
{
    if (!vm.topCallFrame || vm.topCallFrame->callerFrameOrEntryFrame() == vm.topEntryFrame)
        return true;
    std::optional<CompiledFrameIterator> frames = CompiledFrameIterator::tryCreateAtCallerOf(vm, vm.topCallFrame, vm.topEntryFrame);
    return !frames || frames->isAtEnd() || beginsAt(trace, frames->callSite().address);
}

const void* returnAddressOfInnermostCompiledCall(VM& vm)
{
    EntryFrame* entryFrame = vm.topEntryFrame;
    for (CallFrame* frame = vm.topCallFrame; frame && entryFrame; frame = frame->callerFrame(entryFrame)) {
        if (frame->callerFrameOrEntryFrame() == entryFrame)
            continue;
        std::optional<CompiledFrameIterator> frames = CompiledFrameIterator::tryCreateAtCallerOf(vm, frame, entryFrame);
        if (frames && !frames->isAtEnd())
            return frames->callSite().address;
    }
    return nullptr;
}

static bool isAddressInCompiledCode(uint64_t word)
{
    std::span<const uint8_t> code = Image::current()->code();
    return removeReturnAddressSignature<uintptr_t>(std::bit_cast<const void*>(word)) - std::bit_cast<uintptr_t>(code.data()) < code.size();
}

static bool isCaughtByCallersOfNativeCode(VM& vm, CompiledFrameExit exit)
{
    for (unsigned remainingRuns = Options::exceptionStackTraceLimit(); remainingRuns && exit.callFrame; --remainingRuns) {
        if (exit.callFrame->callerFrameOrEntryFrame() == exit.entryFrame)
            return false;
        if (exit.returnPC && isAddressInCompiledCode(std::bit_cast<uintptr_t>(exit.returnPC)))
            return false;
        if (void* taker = vm.aotState().exceptionCatcherStackPointer; taker && taker < static_cast<void*>(exit.callFrame))
            return false;
        if (findHandlerInRun<HandlerSearch::NearestThatEndsThrow>(vm, exit.callFrame, callerStackPointer(exit.callFrame), exit.callFrame->callerFrameOrEntryFrame(), exit.entryFrame))
            return true;
        std::optional<CompiledFrameIterator> frames = CompiledFrameIterator::tryCreateAtCallerOf(vm, exit.callFrame, exit.entryFrame);
        if (!frames || frames->isAtEnd())
            return false;
        if (findCatchInRun(*frames))
            return true;
        if (!frames->isAtEnd())
            return false;
        exit = frames->exit();
    }
    return false;
}

Exception* exceptionKeptByCleanup(uint64_t kept, JSValue thrown)
{
    if (isAddressInCompiledCode(kept))
        return nullptr;
    auto* exception = std::bit_cast<Exception*>(kept);
    return exception->value() == thrown ? exception : nullptr;
}

NEVER_INLINE Exception::StackCaptureAction stackCaptureActionOfThrow(VM& vm, const Instance& instance, JSValue thrown, const CallerFrameAndPC* frameRecordOfOperation, const CompiledUnwindResult* runWithoutHandler)
{
    using Action = Exception::StackCaptureAction;
    if (frameRecordOfOperation->callerFrame->returnPCForInspection() == instance.state->returnAddressOfThrowAfterCleanup()) {
        uint64_t kept = instance.state->keptByCleanup;
        if (!isAddressInCompiledCode(kept))
            return Action::CaptureStack;
        frameRecordOfOperation->callerFrame->setReturnPC(std::bit_cast<void*>(kept));
    }
    if (!runWithoutHandler || needsExceptionForEveryThrow(instance))
        return Action::CaptureStackOfThrow;
    if (runWithoutHandler->runEnd.hasCalledHandlerOfJob && instance.coroutines.promiseOfEnteredHandler)
        return Action::DoNotCaptureStack;
    auto* error = dynamicDowncast<ErrorInstance>(thrown);
    if (!error || !error->returnAddresses())
        return Action::CaptureStackOfThrow;
    return isCaughtByCallersOfNativeCode(vm, runWithoutHandler->exit) ? Action::CaptureStack : Action::CaptureStackOfThrow;
}

} // namespace JSC::AOT

namespace JSC {

CatchInfo::CatchInfo(const AOT::CompiledHandler& handler)
{
    m_valid = true;
    m_type = handler.kind == AOT::CompiledHandlerKind::Finally ? HandlerType::Finally : HandlerType::Catch;
    m_nativeCode = CodePtr<ExceptionHandlerPtrTag>::fromTaggedPtr(tagCodePtr<ExceptionHandlerPtrTag>(const_cast<void*>(AOT::Image::current()->stubAddress(AOT::catchException()))));
    m_nativeCodeForDispatchAndCatch = CodePtr<ExceptionHandlerPtrTag>::fromTaggedPtr(tagCodePtr<ExceptionHandlerPtrTag>(handler.code));
    m_catchPCForInterpreter = { static_cast<JSInstruction*>(nullptr) };
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
