/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTRecordTypes.h"
#include "AOTSavedFrameMap.h"
#include "AOTVector.h"
#include "CallData.h"
#include "GPRInfo.h"
#include "JSObject.h"
#include "MarkedBlockCage.h"
#include "MarkedSpace.h"
#include <algorithm>
#include <array>
#include <optional>
#include <span>
#include <wtf/Atomics.h>
#include <wtf/MathExtras.h>
#include <wtf/PtrTag.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class JSPromise;

namespace AOT {

struct Instance;

struct SuspensionWords {
    uint64_t siteWord;
    uint64_t preservedRegister;
};

enum class SuspensionKind : uint8_t { Await, Yield };

struct SuspendedMachineFrame {
    inline size_t numberOfWords() const;
    inline const uint64_t* firstSavedWord() const;

    uint64_t* frame;
    const uint64_t* bottom;
    void* resumeAddress; // As in the frame record of a callee of the frame.
    const SuspensionWords* words;
};

class SavedFrame final : public JSNonFinalObject {
public:
    using Base = JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags | OverridesGetCallData;
    static constexpr DestructionMode needsDestruction = DoesNotNeedDestruction;

    template<typename CellType, SubspaceAccess>
    static CompleteSubspace* subspaceFor(VM& vm) { return &vm.heap.savedFrameSpace(); }

    static Structure* createStructure(VM&, JSGlobalObject*);

    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;
    template<typename Visitor> ALWAYS_INLINE static void visitFields(SavedFrame*, Visitor&);
    static CallData getCallData(JSCell*);

#if CPU(X86_64)
    static constexpr GPRReg preservedRegister = X86Registers::ebx;
#else
    static constexpr GPRReg preservedRegister = InvalidGPRReg;
#endif
    static constexpr uint32_t locationInRegister = 0;
    static uint32_t locationInFrame(intptr_t offsetFromFramePointer)
    {
        RELEASE_ASSERT(offsetFromFramePointer < 0 && !(offsetFromFramePointer % static_cast<intptr_t>(sizeof(uint64_t))));
        return static_cast<uint32_t>(-offsetFromFramePointer / static_cast<intptr_t>(sizeof(uint64_t)));
    }
    static uint32_t narrowLocationInFrame(intptr_t offsetFromFramePointer)
    {
        RELEASE_ASSERT(offsetFromFramePointer < 0 && !(offsetFromFramePointer % static_cast<intptr_t>(sizeof(uint32_t))));
        return static_cast<uint32_t>(-offsetFromFramePointer / static_cast<intptr_t>(sizeof(uint32_t)));
    }
    static constexpr uint32_t locationHolding(uint32_t narrowLocation) { return (narrowLocation + 1) / 2; }
    static constexpr bool isInUpperHalf(uint32_t narrowLocation) { return narrowLocation % 2; }

    static constexpr unsigned liveSlotMapOffsetBits = 18;
    static constexpr uint32_t functionSavesPreservedRegister = 1u << liveSlotMapOffsetBits;
    static constexpr uint32_t functionSavesR15 = 2u << liveSlotMapOffsetBits;
    static constexpr unsigned savedRegisterBits = 2;
    static constexpr unsigned skippedPairsShift = liveSlotMapOffsetBits + savedRegisterBits;
    static constexpr unsigned skippedPairsBits = 4;
    static constexpr uint32_t manySkippedPairs = (1u << skippedPairsBits) - 1;
    static constexpr unsigned promiseLocationShift = skippedPairsShift + skippedPairsBits;
    static constexpr unsigned promiseLocationBits = 16;
    static constexpr unsigned manySkippedPairsShift = promiseLocationShift + promiseLocationBits;
    static constexpr size_t maxNumberOfWords = UINT16_MAX;
    static_assert(manySkippedPairsShift + 16 <= 63 && !(maxNumberOfWords >> promiseLocationBits));
    static constexpr uint32_t numberOfWordsSkippedFor(uint32_t deadWordsAtBottom) { return deadWordsAtBottom & ~1u; }
    static std::optional<uint64_t> siteWord(uint32_t liveSlotMapOffset, uint32_t promiseLocation, uint32_t savedRegistersOrPairs, uint32_t deadWordsAtBottom = 0, size_t numberOfWordsInFrame = 0)
    {
        if (liveSlotMapOffset >> liveSlotMapOffsetBits || savedRegistersOrPairs >> savedRegisterBits || promiseLocation >> promiseLocationBits || numberOfWordsInFrame > maxNumberOfWords || deadWordsAtBottom > maxNumberOfWords)
            return std::nullopt;
        uint64_t skippedPairs = numberOfWordsSkippedFor(deadWordsAtBottom) / 2;
        uint64_t word = liveSlotMapOffset | savedRegistersOrPairs << liveSlotMapOffsetBits | static_cast<uint64_t>(promiseLocation) << promiseLocationShift;
        if (skippedPairs < manySkippedPairs)
            return word | skippedPairs << skippedPairsShift;
        return word | static_cast<uint64_t>(manySkippedPairs) << skippedPairsShift | skippedPairs << manySkippedPairsShift;
    }
    static constexpr uint32_t liveSlotMapOffsetOf(uint64_t siteWord) { return static_cast<uint32_t>(siteWord) & ((1u << liveSlotMapOffsetBits) - 1); }
    static constexpr uint32_t savedRegistersOrPairsOf(uint64_t siteWord) { return static_cast<uint32_t>(siteWord >> liveSlotMapOffsetBits) & ((1u << savedRegisterBits) - 1); }
    static constexpr uint32_t promiseLocationOf(uint64_t siteWord) { return static_cast<uint32_t>(siteWord >> promiseLocationShift) & ((1u << promiseLocationBits) - 1); }
    static constexpr uint32_t skippedAtTopOf(uint64_t siteWord) { return skippedAtTopFor(savedRegistersOrPairsOf(siteWord)); }
    static constexpr uint32_t skippedAtTopFor(uint32_t savedRegistersOrPairs)
    {
#if CPU(X86_64)
        return savedRegistersOrPairs == (functionSavesPreservedRegister | functionSavesR15) >> liveSlotMapOffsetBits ? 2 : 0;
#else
        return 2 * savedRegistersOrPairs;
#endif
    }
    static constexpr uint32_t skippedAtBottomOf(uint64_t siteWord)
    {
        uint32_t skippedPairs = static_cast<uint32_t>(siteWord >> skippedPairsShift) & manySkippedPairs;
        return 2 * (skippedPairs == manySkippedPairs ? static_cast<uint16_t>(siteWord >> manySkippedPairsShift) : skippedPairs);
    }

    static SavedFrame* create(VM&, Instance&, CoroutineKind, size_t numberOfWords, uint32_t savedRegistersOrPairs, uint32_t skippedAtBottom);
    static SavedFrame* create(VM&, Instance&, CoroutineKind, const SuspendedMachineFrame&);
    static SavedFrame* saveAsyncFunction(VM&, Instance&, const SuspendedMachineFrame&);
    static SavedFrame* createForAsyncFunction(VM&, Instance&, const SuspendedMachineFrame&);
    static SavedFrame* createHeapFrame(VM&, Instance&, size_t numberOfWords, void* resumeAddress);
    static SavedFrame* forFrame(const Instance&, const uint64_t* frame);
    static constexpr uint32_t generatorWord = 1;
    void suspendAtYield(VM&, JSCell* generator, void* resumeAddress); // The caller has signed the address for this frame.
    void save(VM&, const SuspendedMachineFrame&, SuspensionKind);
    void willBeRestoredToStack()
    {
        willWrite();
        m_liveSlotMapOffsetPlusOne = 0;
        didWrite();
    }

    CoroutineKind kind() const { return m_kind; }
    bool isOnStack() const { return !m_liveSlotMapOffsetPlusOne; }
    void setIsEnteredByJobLoop(bool isEnteredByJobLoop) { m_flags = static_cast<uint8_t>((m_flags & ~(isEnteredByJobLoopFlag | hasPassedAwaitOnStackFlag | goesOnInContextOfItsAwaitFlag)) | (isEnteredByJobLoop ? isEnteredByJobLoopFlag : 0)); }
    SuspensionKind suspensionKind() const { return m_flags & isSuspendedAtYieldFlag ? SuspensionKind::Yield : SuspensionKind::Await; }
    bool hasPassedAwaitOnStack() const { return m_flags & hasPassedAwaitOnStackFlag; }
    void notePassedAwaitOnStack() { m_flags |= hasPassedAwaitOnStackFlag; }
    bool goesOnInContextOfItsAwait() const { return m_flags & goesOnInContextOfItsAwaitFlag; }
    void setGoesOnInContextOfItsAwait(bool goesOn)
    {
        m_flags = static_cast<uint8_t>((m_flags & ~goesOnInContextOfItsAwaitFlag) | (goesOn ? goesOnInContextOfItsAwaitFlag : 0));
        m_asyncContext = JSValue::encode(jsUndefined());
    }
    JSValue contextOfAwait() const { return m_asyncContext ? JSValue::decode(m_asyncContext) : jsUndefined(); }
    void setStepStatus(AsyncGeneratorStepStatus status) { m_flags = (m_flags & ~stepStatusMask) | static_cast<uint8_t>(status) << stepStatusShift; }
    AsyncGeneratorStepStatus stepStatus() const { return static_cast<AsyncGeneratorStepStatus>((m_flags & stepStatusMask) >> stepStatusShift); }
    bool liesOnHeap() const { return m_numberOfSavedRegisterPairs & liesOnHeapBit; }
    const void* resumeAddress() const { return removeReturnAddressSignature(m_resumeAddress); }
    const void* modifierOfResumeAddress() const;
    std::optional<uint64_t> wordAt(uint32_t location) const;

    enum class Continuation : uint8_t { None, Promise, Waiter, CombinatorElement };
    static constexpr uint32_t maxCombinatorElements = 32;

    Continuation continuation() const { return std::min(m_continuation, Continuation::CombinatorElement); }
    JSPromise* promise() const;
    SavedFrame* waiter() const;
    JSPromise* promiseOfCombinator() const;
    JSCell* promiseOrWaiter() const { return m_promiseOrWaiter; }
    void setWaiter(VM&, SavedFrame* waiter, JSValue asyncContext);
    void queueResumeJob(JSGlobalObject*, VM&, JSValue resolution, bool isRejected, JSValue asyncContext);
    void setCombinatorElement(VM&, JSCell* globalContext, uint32_t index);
    void fulfill(JSGlobalObject* globalObject, VM& vm, JSValue value) { settle(globalObject, vm, value, false); }
    void reject(JSGlobalObject* globalObject, VM& vm, JSValue error) { settle(globalObject, vm, error, true); }
    JSPromise* ensurePromise(JSGlobalObject*, VM&);

    static constexpr uint8_t isEnteredByJobLoopFlag = 1;
    static constexpr uint8_t isSuspendedAtYieldFlag = 2;
    static constexpr unsigned stepStatusShift = 2;
    static constexpr uint8_t stepStatusMask = 3 << stepStatusShift;
    static constexpr uint8_t hasPassedAwaitOnStackFlag = 16;
    static constexpr uint8_t goesOnInContextOfItsAwaitFlag = 64;
    static constexpr uint8_t liesOnHeapBit = 128;
    static constexpr unsigned throwsIntoAwaitShift = 8;
    static constexpr uint32_t minWordsForStringMove = 32;
    static constexpr size_t maxWordsAllocatedInStub = (MarkedSpace::largeCutoff - 64) / sizeof(uint64_t);
    // The resume address is signed with the address of its word and these bits on top, which no stack pointer has.
    static constexpr uint16_t discriminatorOfResumeAddress = 0x7a5e;
    static constexpr unsigned discriminatorShift = 48;
    static constexpr ptrdiff_t offsetOfNumberOfWords() { return OBJECT_OFFSETOF(SavedFrame, m_numberOfWords); }
    static constexpr ptrdiff_t offsetOfNumberOfWordsSkippedAtBottom() { return OBJECT_OFFSETOF(SavedFrame, m_numberOfWordsSkippedAtBottom); }
    static constexpr ptrdiff_t offsetOfVersion() { return OBJECT_OFFSETOF(SavedFrame, m_version); }
    static constexpr ptrdiff_t offsetOfLiveSlotMapOffsetPlusOne() { return OBJECT_OFFSETOF(SavedFrame, m_liveSlotMapOffsetPlusOne); }
    static constexpr ptrdiff_t offsetOfKind() { return OBJECT_OFFSETOF(SavedFrame, m_kind); }
    static constexpr ptrdiff_t offsetOfNumberOfSavedRegisterPairs() { return OBJECT_OFFSETOF(SavedFrame, m_numberOfSavedRegisterPairs); }
    static constexpr ptrdiff_t offsetOfFlags() { return OBJECT_OFFSETOF(SavedFrame, m_flags); }
    static constexpr ptrdiff_t offsetOfContinuation() { return OBJECT_OFFSETOF(SavedFrame, m_continuation); }
    static constexpr ptrdiff_t offsetOfResumeAddressForTesting() { return offsetOfResumeAddress(); }
    static constexpr ptrdiff_t offsetOfPromiseOrWaiter() { return OBJECT_OFFSETOF(SavedFrame, m_promiseOrWaiter); }
    static constexpr ptrdiff_t offsetOfAsyncContext() { return OBJECT_OFFSETOF(SavedFrame, m_asyncContext); }
    static constexpr ptrdiff_t offsetOfPreservedRegister() { return OBJECT_OFFSETOF(SavedFrame, m_preservedRegister); }
    static constexpr ptrdiff_t offsetOfCapacityOfHeapFrame() { return offsetOfPreservedRegister(); }
    static constexpr ptrdiff_t offsetOfWords() { return sizeof(SavedFrame); }
    static constexpr size_t allocationSize(size_t numberOfWords) { return sizeof(SavedFrame) + numberOfWords * sizeof(uint64_t); }

private:
    // Generated code gets at the word through stubs/AOTSavedCodeAddresses.h.
    friend struct ResumeAddressWord;
    static constexpr ptrdiff_t offsetOfResumeAddress() { return OBJECT_OFFSETOF(SavedFrame, m_resumeAddress); }

    SavedFrame(VM& vm, Structure* structure, CoroutineKind kind, uint16_t numberOfWords, uint8_t savedRegistersOrPairs, uint16_t skippedAtBottom)
        : Base(vm, structure)
        , m_numberOfWords(numberOfWords)
        , m_numberOfWordsSkippedAtBottom(skippedAtBottom)
        , m_kind(kind)
        , m_numberOfSavedRegisterPairs(savedRegistersOrPairs)
    {
    }

    uint32_t numberOfWordsSkippedAtTop() const { return skippedAtTopFor(m_numberOfSavedRegisterPairs); }

    uint64_t* words() { return reinterpret_cast<uint64_t*>(this + 1); }
    const uint64_t* words() const { return reinterpret_cast<const uint64_t*>(this + 1); }
    void willWrite()
    {
        ++m_version;
        WTF::storeStoreFence();
    }
    void didWrite()
    {
        WTF::storeStoreFence();
        ++m_version;
    }
    std::optional<SavedFrameMap> liveSlotMap(uint32_t offsetPlusOne) const;
    template<typename Visitor> NEVER_INLINE static void visitFieldsListedByLongMap(SavedFrame*, Visitor&, uint32_t version);
    std::optional<uint32_t> narrowReferenceAt(uint32_t narrowLocation) const;
    JSCell* cellIn(uint64_t word) const;
    void settle(JSGlobalObject*, VM&, JSValue, bool isRejected);
    uint32_t combinatorIndex() const { return static_cast<uint32_t>(m_continuation) - static_cast<uint32_t>(Continuation::CombinatorElement); }

    uint16_t m_numberOfWords;
    uint16_t m_numberOfWordsSkippedAtBottom;
    uint32_t m_version { 0 };
    uint32_t m_liveSlotMapOffsetPlusOne { 0 };
    CoroutineKind m_kind;
    Continuation m_continuation { Continuation::None };
    uint8_t m_numberOfSavedRegisterPairs;
    uint8_t m_flags { 0 };
    void* m_resumeAddress { nullptr };
    JSCell* m_promiseOrWaiter { nullptr };
    uint64_t m_preservedRegister { 0 };
    EncodedJSValue m_asyncContext { 0 };
};
static_assert(sizeof(SavedFrame) == 64);
static_assert(SavedFrame::allocationSize(SavedFrame::maxWordsAllocatedInStub) <= MarkedSpace::largeCutoff && SavedFrame::maxWordsAllocatedInStub <= SavedFrame::maxNumberOfWords);
static_assert(SavedFrame::offsetOfNumberOfWords() == sizeof(JSObjectWithButterfly) && SavedFrame::offsetOfVersion() == SavedFrame::offsetOfNumberOfWords() + 4);
static_assert(SavedFrame::offsetOfNumberOfWordsSkippedAtBottom() == SavedFrame::offsetOfNumberOfWords() + 2);
static_assert(SavedFrame::offsetOfKind() + 1 == SavedFrame::offsetOfContinuation() && SavedFrame::offsetOfContinuation() + 1 == SavedFrame::offsetOfNumberOfSavedRegisterPairs() && SavedFrame::offsetOfNumberOfSavedRegisterPairs() + 1 == SavedFrame::offsetOfFlags());
static_assert(static_cast<uint32_t>(SavedFrame::Continuation::CombinatorElement) + SavedFrame::maxCombinatorElements <= UINT8_MAX + 1);
static_assert(!static_cast<unsigned>(AsyncGeneratorStepStatus::Result) && numberOfEnumerators<AsyncGeneratorStepStatus> <= (SavedFrame::stepStatusMask >> SavedFrame::stepStatusShift) + 1);

inline const void* SavedFrame::modifierOfResumeAddress() const
{
    constexpr uintptr_t bitsOfAddress = (1ull << discriminatorShift) - 1;
    return std::bit_cast<const void*>((std::bit_cast<uintptr_t>(&m_resumeAddress) & bitsOfAddress) | static_cast<uintptr_t>(discriminatorOfResumeAddress) << discriminatorShift);
}

inline size_t SuspendedMachineFrame::numberOfWords() const
{
    size_t numberOfSkippedWords = SavedFrame::skippedAtTopOf(words->siteWord) + SavedFrame::skippedAtBottomOf(words->siteWord);
    RELEASE_ASSERT(static_cast<size_t>(frame - bottom) >= numberOfSkippedWords);
    return frame - bottom - numberOfSkippedWords;
}

inline const uint64_t* SuspendedMachineFrame::firstSavedWord() const
{
    return bottom + SavedFrame::skippedAtBottomOf(words->siteWord);
}

ALWAYS_INLINE std::optional<uint64_t> SavedFrame::wordAt(uint32_t location) const
{
    if (location == locationInRegister) {
        if constexpr (preservedRegister == InvalidGPRReg)
            return std::nullopt;
        return m_preservedRegister;
    }
    uint32_t lastLocation = m_numberOfWords + numberOfWordsSkippedAtTop();
    if (location <= numberOfWordsSkippedAtTop() || location > lastLocation)
        return std::nullopt;
    return words()[lastLocation - location];
}

ALWAYS_INLINE std::optional<uint32_t> SavedFrame::narrowReferenceAt(uint32_t narrowLocation) const
{
    std::optional<uint64_t> word = wordAt(locationHolding(narrowLocation));
    if (!word)
        return std::nullopt;
    return static_cast<uint32_t>(isInUpperHalf(narrowLocation) ? *word >> 32 : *word);
}

// A narrow reference of zero widens to the base of the cage, where no cell lies.
ALWAYS_INLINE JSCell* SavedFrame::cellIn(uint64_t word) const
{
    JSValue value = JSValue::decode(static_cast<EncodedJSValue>(word));
    return value && value.isCell() && word != cageBaseOf(this) ? value.asCell() : nullptr;
}

template<typename Visitor>
ALWAYS_INLINE void SavedFrame::visitFields(SavedFrame* saved, Visitor& visitor)
{
    visitor.appendUnbarriered(saved->m_promiseOrWaiter);
    visitor.appendUnbarriered(JSValue::decode(saved->m_asyncContext));
    if (saved->liesOnHeap()) {
        for (uint32_t index = 0; index < saved->m_numberOfWords; ++index)
            visitor.appendUnbarriered(JSValue::decode(static_cast<EncodedJSValue>(WTF::atomicLoad<MemoryOrder::Relaxed>(&saved->words()[index]))));
        return;
    }
    uint32_t version = saved->m_version;
    WTF::loadLoadFence();
    uint32_t mapOffsetPlusOne = saved->m_liveSlotMapOffsetPlusOne;
    if (version & 1) {
        visitor.didRace(saved, "a SavedFrame is being written");
        return;
    }
    uint64_t locations = 0;
    if (mapOffsetPlusOne) {
        std::optional<SavedFrameMap> map = saved->liveSlotMap(mapOffsetPlusOne);
        std::optional<uint64_t> bits = map ? map->onlyValueBits() : std::nullopt;
        if (!bits) {
            visitFieldsListedByLongMap(saved, visitor, version);
            return;
        }
        locations = *bits;
    }
    uint32_t skippedAtTop = saved->numberOfWordsSkippedAtTop();
    uint32_t lastLocation = saved->m_numberOfWords + skippedAtTop;
    bool isWellFormed = !(locations & ((2ull << skippedAtTop) - 2)) && (lastLocation >= 63 || !(locations >> (lastLocation + 1)));
    if constexpr (preservedRegister == InvalidGPRReg)
        isWellFormed &= !(locations & 1);
    std::array<JSCell*, 64> cells;
    unsigned numberOfCells = 0;
    if (isWellFormed) [[likely]] {
        const uint64_t* endOfWords = saved->words() + lastLocation;
        for (; locations; locations &= locations - 1) {
            unsigned location = ctz(locations);
            if (JSCell* cell = saved->cellIn(location == locationInRegister ? saved->m_preservedRegister : endOfWords[-static_cast<ptrdiff_t>(location)]))
                cells[numberOfCells++] = cell;
        }
    }
    WTF::loadLoadFence();
    if (saved->m_version != version) {
        visitor.didRace(saved, "a SavedFrame is being written");
        return;
    }
    RELEASE_ASSERT(isWellFormed);
    for (unsigned index = 0; index < numberOfCells; ++index)
        visitor.appendUnbarriered(cells[index]);
}

template<typename Visitor>
NEVER_INLINE void SavedFrame::visitFieldsListedByLongMap(SavedFrame* saved, Visitor& visitor, uint32_t version)
{
    Vector<JSCell*, 32> cells;
    Vector<uint32_t, 8> narrowReferences;
    auto collectLiveCells = [&](uint32_t offsetPlusOne) {
        std::optional<SavedFrameMap> map = saved->liveSlotMap(offsetPlusOne);
        if (!map)
            return false;
        bool hasAllValues = map->forEachValue([&](uint32_t location) {
            std::optional<uint64_t> word = saved->wordAt(location);
            if (!word)
                return false;
            if (JSCell* cell = saved->cellIn(*word))
                cells.append(cell);
            return true;
        });
        return hasAllValues && map->forEachNarrowReference([&](uint32_t narrowLocation) {
            std::optional<uint32_t> reference = saved->narrowReferenceAt(narrowLocation);
            if (!reference)
                return false;
            narrowReferences.append(*reference);
            return true;
        });
    };
    bool isWellFormed = true;
    if (uint32_t offsetPlusOne = saved->m_liveSlotMapOffsetPlusOne; offsetPlusOne && !(version & 1))
        isWellFormed = collectLiveCells(offsetPlusOne);
    WTF::loadLoadFence();
    if (version & 1 || saved->m_version != version) {
        visitor.didRace(saved, "a SavedFrame is being written");
        return;
    }
    RELEASE_ASSERT(isWellFormed);
    for (JSCell* referencedCell : cells)
        visitor.appendUnbarriered(referencedCell);
    for (uint32_t reference : narrowReferences)
        visitNarrowReference(visitor, saved, reference);
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
