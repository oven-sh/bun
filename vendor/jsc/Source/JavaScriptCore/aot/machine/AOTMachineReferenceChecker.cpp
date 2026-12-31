/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTMachineChecker.h"

#if ENABLE(AOT)

#include "AOTSavedFrame.h"
#include <algorithm>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT { namespace Machine {

class CollectorRulesChecker {
    WTF_MAKE_NONCOPYABLE(CollectorRulesChecker);
public:
    explicit CollectorRulesChecker(Procedure&);
    bool run();

private:
    static constexpr uint32_t none = UINT32_MAX;
    static constexpr unsigned numberOfRegisters = 64;

    struct WatchedValue {
        const Operation* value;
        const Block* block;
        Position definition;
        uint32_t firstRead { none };
        SpillIndex pointerBeside { noSpill };
        bool pointerIsKeptInFramedPartAlone { false };
    };
    struct Read {
        const Block* block;
        Position position;
        uint32_t next;
    };
    struct LastRead {
        uint32_t watched;
        Position position;
        uint32_t nextInBlock;
    };
    struct LiveAtEnd {
        uint32_t firstAcrossBlocks;
        uint32_t nextOfBlock;
        uint64_t bits;
    };
    struct Safepoint {
        const PatchOperation* patch;
        Position late;
    };

    bool fail(FailureKind kind, const Operation* operation, PlaceOfCheck check = PlaceOfCheck::here())
    {
        m_proc.fail(kind, operation, check);
        m_failed = true;
        return false;
    }

    static bool isCageBase(const Operation* base)
    {
        if (base->opcode() == Add && base->hasNoPosition())
            base = base->child(0);
        return base->isArgumentReg(Reg(cellCageBaseGPR));
    }

    bool needsPointerBeside(const Operation*) const;
    bool isFrameAddress(const Operation*) const;
    bool isComputedFromFrameAddress(const Operation*) const;
    bool isInnerPointer(const Operation* value) const { return value->has(OperationFlag::IsInnerPointer) || (!value->hasNoPosition() && m_joinsInnerPointers.get(value->index())); }
    bool holdsCompressedPointer(const Operation*) const;
    bool isPointerHeldAcross(const Operation*, const Safepoint&) const;
    const Operation* keeperOf(const Operation*) const;

    void findFrameAddresses();
    void findJoinsOfInnerPointers();
    void findNumbersInAddresses();
    bool noteNumberInAddress(const Operation*);
    bool readsNumberInAddress(const Operation* user) const;
    void findWatchedValues();
    void define(const Operation*, const Block*, Position);
    void noteRead(const Operation*, const Block*, Position);
    void noteReadsOf(const Operation*, const Block*, Position);
    void findLiveness();

    const Operation* valueIn(Location location) const
    {
        return location.isRegister() && location.reg().index() < numberOfRegisters ? m_valueIn[location.reg().index()] : nullptr;
    }
    void put(Location location, const Operation* value)
    {
        if (!location.isRegister() || location.reg().index() >= numberOfRegisters)
            return;
        m_valueIn[location.reg().index()] = value;
        if (value)
            m_registersThatHoldValues |= maskOf(location.reg());
        else
            m_registersThatHoldValues &= ~maskOf(location.reg());
    }

    void clearRegisters(RegisterMask registers)
    {
        forEachRegister(registers & m_registersThatHoldValues, [&](Reg reg) {
            m_valueIn[reg.index()] = nullptr;
        });
        m_registersThatHoldValues &= ~registers;
    }

    void enter(const Block*);
    void passSteps(uint32_t begin, uint32_t end);
    void pass(const Step&);
    void execute(const Step&);
    bool followsDefinitionOf(const WatchedValue&) const;
    bool standsAtHeadOfFramedPartBehind(const WatchedValue&) const;

    void checkSafepoint(const Safepoint&);
    bool checkOperandsOfSuspension(const Safepoint&);
    bool checkAcross(const Operation*, const Safepoint&);
    bool checkAcross(const WatchedValue& watched, const Safepoint& safepoint)
    {
        bool isDefinedBehind = watched.block == m_block && watched.definition >= safepoint.late;
        return isDefinedBehind || checkAcross(watched.value, safepoint);
    }
    bool isRootOf(const PatchOperation* suspension, const Operation* value) const { return m_rootOfSuspension[value->index()] == suspension->index(); }
    bool spillHolds(SpillIndex, const Operation*, bool holdsPointer, const Safepoint&) const;
    bool isHeld(const Operation*, const Safepoint&) const;

    Procedure& m_proc;
    Arena& m_arena;
    const Order& m_order;
    const Liveness& m_liveness;
    const Allocation& m_allocation;
    std::span<const SpillFacts> m_spills;
    RegisterMask m_registersKeptAtSuspensions { 0 };

    ArenaVector<WatchedValue> m_watched;
    struct PointerKeptAtHead {
        uint32_t watched;
        const Block* head;
    };
    ArenaVector<PointerKeptAtHead> m_pointersKeptAtHeads;
    ArenaVector<uint32_t> m_pointersKeptInRareBlock;
    const Block* m_rareBlockThatKeepsPointers { nullptr };
    ArenaVector<Read> m_reads;
    ArenaVector<LastRead> m_lastReads;
    ArenaVector<LiveAtEnd> m_liveAtEnds;
    ArenaVector<uint32_t> m_watchedAcrossBlocks;
    ArenaVector<uint32_t> m_watchedOf;
    ArenaVector<SpillIndex> m_saveOf;
    ArenaVector<uint32_t> m_rootOfSuspension;
    BitSpan m_isDisplaced;
    BitSpan m_isFrameAddress;
    BitSpan m_joinsInnerPointers;
    BitSpan m_isNumberInAddress;
    ArenaVector<uint32_t> m_firstLastReadIn;
    ArenaVector<uint32_t> m_firstLiveAtEndOf;

    const Block* m_block { nullptr };
    const Operation* m_valueIn[numberOfRegisters] { };
    RegisterMask m_registersThatHoldValues { 0 };
    bool m_failed { false };
};

CollectorRulesChecker::CollectorRulesChecker(Procedure& proc)
    : m_proc(proc)
    , m_arena(proc.arena())
    , m_order(proc.order())
    , m_liveness(proc.liveness())
    , m_allocation(proc.allocation())
    , m_spills(proc.allocation().spills())
{
    if constexpr (SavedFrame::preservedRegister != InvalidGPRReg)
        m_registersKeptAtSuspensions = maskOf(Reg(SavedFrame::preservedRegister));

    uint32_t numberOfOperations = proc.numberOfOperations();
    m_watchedOf.fill(m_arena, numberOfOperations, none);
    m_saveOf.fill(m_arena, numberOfOperations, noSpill);
    m_rootOfSuspension.fill(m_arena, numberOfOperations, none);
    m_isDisplaced = BitSpan::create(m_arena, numberOfOperations);
    m_isFrameAddress = BitSpan::create(m_arena, numberOfOperations);
    m_joinsInnerPointers = BitSpan::create(m_arena, numberOfOperations);
    m_isNumberInAddress = BitSpan::create(m_arena, numberOfOperations);
    m_firstLastReadIn.fill(m_arena, m_order.blocksInOrder().size(), none);
    m_firstLiveAtEndOf.fill(m_arena, m_order.blocksInOrder().size(), none);
}

bool CollectorRulesChecker::needsPointerBeside(const Operation* value) const
{
    return m_proc.traits().usesNarrowReferences && value->isNarrowReference() && !value->has(OperationFlag::NamesPermanentCell) && !value->hasNoPosition();
}

bool CollectorRulesChecker::isFrameAddress(const Operation* value) const
{
    if (!m_proc.traits().savesFrameOnSuspend)
        return false;
    if (!value->hasNoPosition())
        return m_isFrameAddress.get(value->index());
    if (value->opcode() == Add)
        value = value->child(0);
    return value->opcode() == FramePointer || value->opcode() == SlotBase;
}

bool CollectorRulesChecker::isComputedFromFrameAddress(const Operation* value) const
{
    Opcode opcode = value->opcode();
    if (opcode == Add || opcode == Sub)
        return isFrameAddress(value->child(0)) || isFrameAddress(value->child(1));
    if (opcode == Opaque)
        return isFrameAddress(value->child(0));
    if (opcode == Select)
        return isFrameAddress(value->child(1)) || isFrameAddress(value->child(2));
    return false;
}

bool CollectorRulesChecker::holdsCompressedPointer(const Operation* value) const
{
    if (!m_proc.traits().usesNarrowReferences)
        return false;
    bool holds = false;
    forEachPointerBehindCompressedWord(value, [&](const Operation* pointer) {
        holds |= !pointer->hasNoPosition() && !pointer->has(OperationFlag::NamesPermanentCell);
    });
    return holds;
}

bool CollectorRulesChecker::isPointerHeldAcross(const Operation* pointer, const Safepoint& safepoint) const
{
    if (pointer->hasNoPosition() || pointer->has(OperationFlag::NamesPermanentCell) || isCageBase(pointer))
        return true;
    if (needsPointerBeside(pointer)) {
        uint32_t watched = m_watchedOf[pointer->index()];
        return watched != none && spillHolds(m_watched[watched].pointerBeside, pointer, true, safepoint);
    }
    if (!m_liveness.isFused(pointer))
        return isHeld(pointer, safepoint);
    if (isLoad(pointer->opcode()))
        return false;
    bool isHeldByLeaves = true;
    forEachLeaf(m_liveness, pointer, [&](const Operation*, unsigned, const Operation* leaf) {
        isHeldByLeaves &= isPointerHeldAcross(leaf, safepoint);
    });
    return isHeldByLeaves;
}

const Operation* CollectorRulesChecker::keeperOf(const Operation* value) const
{
    if (m_isDisplaced.get(value->index())) {
        for (const Operation* child : value->children()) {
            if (needsPointerBeside(child) || m_isDisplaced.get(child->index()))
                return child;
        }
        return nullptr;
    }
    if (!value->has(OperationFlag::IsInnerPointer) || !value->numChildren())
        return nullptr;

    const Operation* owner = isLoad(value->opcode()) ? value->lastChild() : value->child(0);
    bool isOffsetInCage = false;
    while (m_liveness.isFused(owner) && owner->numChildren()) {
        if (isLoad(owner->opcode()))
            owner = owner->lastChild();
        else if (owner->opcode() == Add && isCageBase(owner->child(0))) {
            isOffsetInCage = true;
            owner = owner->child(1);
        } else
            owner = owner->child(0);
    }

    if (isOffsetInCage && m_proc.traits().usesNarrowReferences) {
        for (const Operation* word = owner; !word->hasNoPosition(); word = word->child(0)) {
            if (word->isNarrowReference())
                return word;
            if (word->opcode() != Shl && word->opcode() != ZExt32 && word->opcode() != SExt32)
                break;
        }
    }
    return owner->hasNoPosition() ? nullptr : owner;
}

void CollectorRulesChecker::findFrameAddresses()
{
    if (!m_proc.traits().savesFrameOnSuspend)
        return;

    bool markedPhiAlreadyPassed;
    do {
        markedPhiAlreadyPassed = false;
        for (const Block* block : m_order.blocksInOrder()) {
            for (const Operation* operation : block->operations()) {
                if (isComputedFromFrameAddress(operation))
                    m_isFrameAddress.set(operation->index());
            }
            for (const Operation* upsilon : block->upsilons()) {
                const Operation* phi = upsilon->phi();
                if (!phi || m_liveness.isDropped(upsilon) || m_isFrameAddress.get(phi->index()) || !isFrameAddress(upsilon->child(0)))
                    continue;
                m_isFrameAddress.set(phi->index());
                markedPhiAlreadyPassed |= m_order.headOf(phi->owner()) <= m_order.headOf(block);
            }
        }
    } while (markedPhiAlreadyPassed);
}

void CollectorRulesChecker::findJoinsOfInnerPointers()
{
    if (!m_proc.traits().savesFrameOnSuspend)
        return;

    bool markedPhiAlreadyPassed;
    do {
        markedPhiAlreadyPassed = false;
        for (const Block* block : m_order.blocksInOrder()) {
            for (const Operation* operation : block->operations()) {
                if (operation->opcode() == Select && (isInnerPointer(operation->child(1)) || isInnerPointer(operation->child(2))))
                    m_joinsInnerPointers.set(operation->index());
            }
            for (const Operation* upsilon : block->upsilons()) {
                const Operation* phi = upsilon->phi();
                if (!phi || m_liveness.isDropped(upsilon) || m_joinsInnerPointers.get(phi->index()) || !isInnerPointer(upsilon->child(0)))
                    continue;
                m_joinsInnerPointers.set(phi->index());
                markedPhiAlreadyPassed |= m_order.headOf(phi->owner()) <= m_order.headOf(block);
            }
        }
    } while (markedPhiAlreadyPassed);
}

static bool readsBaseOfInstance(const Operation* base)
{
    if (base->opcode() != Load || base->type() != Int64 || !base->has(OperationFlag::NamesPermanentCell))
        return false;
    const Operation* instance = base->lastChild();
    if (instance->opcode() == Add)
        instance = instance->child(0);
    return instance->hasNoPosition() || instance->opcode() == ArgumentReg;
}

static const Operation* numberInAddressOfCell(const Operation* address)
{
    const Operation* number = numberInAddress(address);
    if (!number || number->opcode() != ZExt32)
        return nullptr;
    return readsBaseOfInstance(address->child(address->child(0) == number)) ? number : nullptr;
}

bool CollectorRulesChecker::noteNumberInAddress(const Operation* number)
{
    if (number->hasNoPosition() || needsPointerBeside(number) || m_isNumberInAddress.get(number->index()))
        return false;
    m_isNumberInAddress.set(number->index());
    return true;
}

bool CollectorRulesChecker::readsNumberInAddress(const Operation* user) const
{
    if (user->opcode() == ZExt32)
        return m_isNumberInAddress.get(user->index());
    return numberInAddressOfCell(user);
}

void CollectorRulesChecker::findNumbersInAddresses()
{
    for (const Block* block : m_order.blocksInOrder()) {
        for (const Operation* operation : block->operations()) {
            const Operation* number = numberInAddressOfCell(operation);
            if (number && noteNumberInAddress(number))
                noteNumberInAddress(number->child(0));
        }
    }

    bool notedChildAlreadyPassed;
    do {
        notedChildAlreadyPassed = false;
        for (const Block* block : m_order.blocksInOrder()) {
            for (const Operation* upsilon : block->upsilons()) {
                const Operation* phi = upsilon->phi();
                if (phi && !m_liveness.isDropped(upsilon) && m_isNumberInAddress.get(phi->index()))
                    notedChildAlreadyPassed |= noteNumberInAddress(upsilon->child(0)) && upsilon->child(0)->opcode() == Phi;
            }
        }
    } while (notedChildAlreadyPassed);
}

static bool holdsBitsOfItsChildren(const Operation* value)
{
    switch (value->opcode()) {
    case Add:
        return !value->child(0)->isArgumentReg(Reg(cellCageBaseGPR)) && !value->child(1)->isArgumentReg(Reg(cellCageBaseGPR));
    case Sub:
    case Opaque:
    case Shl:
    case SExt32:
    case ZExt32:
    case Trunc:
        return true;
    default:
        return false;
    }
}

void CollectorRulesChecker::findWatchedValues()
{
    for (const Block* block : m_order.blocksInOrder()) {
        if (block->isEmpty())
            continue;
        Position head = m_order.headOf(block);
        for (const Operation* phi : block->phis()) {
            if (!m_liveness.isDropped(phi))
                define(phi, block, head);
        }
        for (const Operation* operation : m_liveness.sunkInto(block)) {
            noteReadsOf(operation, block, head);
            define(operation, block, head);
        }
        for (unsigned index = 0; index < block->size(); ++index) {
            const Operation* operation = block->at(index);
            if (!m_liveness.standsInItsBlock(operation))
                continue;
            Position early = m_order.earlyPositionOf(block, index);
            noteReadsOf(operation, block, early);
            define(operation, block, early + 1);
        }
        Position positionOfEdges = m_order.earlyPositionOf(block, block->size() - 1);
        for (const Operation* upsilon : block->upsilons()) {
            const Operation* phi = upsilon->phi();
            if (phi && !m_liveness.isDropped(upsilon) && !m_liveness.isDropped(phi) && (upsilon->child(0)->hasNoPosition() || !m_isNumberInAddress.get(upsilon->child(0)->index()) || m_isNumberInAddress.get(phi->index())))
                noteRead(upsilon->child(0), block, positionOfEdges);
        }
    }
}

void CollectorRulesChecker::define(const Operation* value, const Block* block, Position definition)
{
    uint32_t index = value->index();
    if (holdsBitsOfItsChildren(value) && !value->isNarrowReference()) {
        for (const Operation* child : value->children()) {
            if (needsPointerBeside(child) || m_isDisplaced.get(child->index()))
                m_isDisplaced.set(index);
        }
    }
    if (!needsPointerBeside(value) && !holdsCompressedPointer(value) && !m_isFrameAddress.get(index) && !m_joinsInnerPointers.get(index) && !m_isNumberInAddress.get(index) && !keeperOf(value))
        return;
    m_watchedOf[index] = m_watched.size();
    m_watched.append(m_arena, WatchedValue { value, block, definition });
}

void CollectorRulesChecker::noteRead(const Operation* value, const Block* block, Position position)
{
    uint32_t watched = m_watchedOf[value->index()];
    if (watched == none)
        return;
    uint32_t& firstRead = m_watched[watched].firstRead;
    m_reads.append(m_arena, Read { block, position, firstRead });
    firstRead = m_reads.size() - 1;
}

static bool comparesNarrowReferenceWithConstant(const Operation* user, unsigned childIndex, const Operation* leaf)
{
    if (!leaf->isNarrowReference())
        return false;
    if (user->opcode() == Switch)
        return true;
    return isComparison(user->opcode()) && user->child(!childIndex)->hasNoPosition() && user->child(!childIndex)->hasInt32();
}

void CollectorRulesChecker::noteReadsOf(const Operation* operation, const Block* block, Position position)
{
    forEachLeaf(m_liveness, operation, [&](const Operation* user, unsigned childIndex, const Operation* leaf) {
        if (!leaf->hasNoPosition() && m_isNumberInAddress.get(leaf->index()) && !readsNumberInAddress(user))
            return;
        if (!comparesNarrowReferenceWithConstant(user, childIndex, leaf))
            noteRead(leaf, block, position);
    });
}

// Liveness is found for 64 values at a time, the longest-lived first, so that many values which are live across many blocks take few words.
void CollectorRulesChecker::findLiveness()
{
    std::span<Block* const> blocks = m_order.blocksInOrder();
    std::span<uint64_t> definedIn = m_arena.createSpan<uint64_t>(blocks.size());
    std::span<uint64_t> liveAtHead = m_arena.createSpan<uint64_t>(blocks.size());
    std::span<uint64_t> liveAtEnd = m_arena.createSpan<uint64_t>(blocks.size());
    std::span<uint64_t> pendingBlocks = m_arena.createSpan<uint64_t>((blocks.size() + 63) / 64);
    ArenaVector<uint32_t> blocksWithLiveAtEnd;
    size_t lastPendingWord = 0;
    uint32_t numberOfPendingBlocks = 0;

    auto indexOf = [&](const Block* block) {
        return m_order.of(block).orderIndex;
    };
    auto addLiveAtHead = [&](uint32_t block, uint64_t bits) {
        if (!liveAtHead[block]) {
            pendingBlocks[block / 64] |= uint64_t { 1 } << (block % 64);
            lastPendingWord = std::max<size_t>(lastPendingWord, block / 64);
            ++numberOfPendingBlocks;
        }
        liveAtHead[block] |= bits;
    };
    auto takeLastPendingBlock = [&] {
        while (!pendingBlocks[lastPendingWord])
            --lastPendingWord;
        uint32_t bit = 63 - static_cast<uint32_t>(std::countl_zero(pendingBlocks[lastPendingWord]));
        pendingBlocks[lastPendingWord] ^= uint64_t { 1 } << bit;
        --numberOfPendingBlocks;
        return static_cast<uint32_t>(lastPendingWord * 64 + bit);
    };

    auto addLastRead = [&](uint32_t watched, const Read& read) {
        uint32_t block = indexOf(read.block);
        m_lastReads.append(m_arena, LastRead { watched, read.position, m_firstLastReadIn[block] });
        m_firstLastReadIn[block] = m_lastReads.size() - 1;
    };

    ArenaVector<Position> distanceToLastRead;
    distanceToLastRead.fill(m_arena, m_watched.size(), 0);
    for (uint32_t watched = 0; watched < m_watched.size(); ++watched) {
        const WatchedValue& value = m_watched[watched];
        bool isReadInAnotherBlock = false;
        for (uint32_t read = value.firstRead; read != none; read = m_reads[read].next) {
            isReadInAnotherBlock |= m_reads[read].block != value.block;
            distanceToLastRead[watched] = std::max(distanceToLastRead[watched], m_reads[read].position - value.definition);
        }
        if (isReadInAnotherBlock) {
            m_watchedAcrossBlocks.append(m_arena, watched);
            continue;
        }
        for (uint32_t read = value.firstRead; read != none; read = m_reads[read].next)
            addLastRead(watched, m_reads[read]);
    }
    std::ranges::sort(m_watchedAcrossBlocks.span(), std::ranges::greater { }, [&](uint32_t watched) {
        return distanceToLastRead[watched];
    });

    for (uint32_t end = m_watchedAcrossBlocks.size(); end;) {
        uint32_t begin = (end - 1) / 64 * 64;
        for (uint32_t number = begin; number < end; ++number) {
            const WatchedValue& value = m_watched[m_watchedAcrossBlocks[number]];
            uint64_t bit = uint64_t { 1 } << (number - begin);
            definedIn[indexOf(value.block)] |= bit;
            for (uint32_t read = value.firstRead; read != none; read = m_reads[read].next) {
                if (m_reads[read].block != value.block)
                    addLiveAtHead(indexOf(m_reads[read].block), bit);
            }
        }

        while (numberOfPendingBlocks) {
            uint32_t block = takeLastPendingBlock();
            uint64_t live = std::exchange(liveAtHead[block], 0);
            for (const Block* predecessor : m_order.of(blocks[block]).predecessors) {
                uint32_t index = indexOf(predecessor);
                uint64_t found = live & ~liveAtEnd[index];
                if (!found)
                    continue;
                if (!liveAtEnd[index])
                    blocksWithLiveAtEnd.append(m_arena, index);
                liveAtEnd[index] |= found;
                if (uint64_t liveThroughBlock = found & ~definedIn[index])
                    addLiveAtHead(index, liveThroughBlock);
            }
        }

        for (uint32_t number = begin; number < end; ++number) {
            uint32_t watched = m_watchedAcrossBlocks[number];
            const WatchedValue& value = m_watched[watched];
            uint64_t bit = uint64_t { 1 } << (number - begin);
            definedIn[indexOf(value.block)] = 0;
            for (uint32_t read = value.firstRead; read != none; read = m_reads[read].next) {
                if (!(liveAtEnd[indexOf(m_reads[read].block)] & bit))
                    addLastRead(watched, m_reads[read]);
            }
        }
        for (uint32_t block : blocksWithLiveAtEnd) {
            m_liveAtEnds.append(m_arena, LiveAtEnd { begin, m_firstLiveAtEndOf[block], std::exchange(liveAtEnd[block], 0) });
            m_firstLiveAtEndOf[block] = m_liveAtEnds.size() - 1;
        }
        blocksWithLiveAtEnd.shrink(0);
        end = begin;
    }
}

void CollectorRulesChecker::enter(const Block* block)
{
    m_block = block;
    clearRegisters(m_registersThatHoldValues);
    for (const RegisterBinding& binding : m_allocation.registersAtHeadOf(block))
        put(Location::reg(binding.reg), binding.value);
    if (!block->isEntry())
        return;
    for (const Operation* operation : block->operations()) {
        if (operation->opcode() == ArgumentReg && m_liveness.standsInItsBlock(operation))
            put(Location::reg(operation->argumentReg()), operation);
    }
}

void CollectorRulesChecker::passSteps(uint32_t begin, uint32_t end)
{
    std::span<const Step> steps = m_allocation.steps();
    end = std::min(end, static_cast<uint32_t>(steps.size()));
    for (uint32_t index = begin; index < end && !m_failed; ++index)
        pass(steps[index]);
}

bool CollectorRulesChecker::followsDefinitionOf(const WatchedValue& watched) const
{
    if (watched.block == m_block)
        return true;
    return watched.value->endsBlock() && watched.block->numSuccessors() && watched.block->successor(0).block() == m_block;
}

bool CollectorRulesChecker::standsAtHeadOfFramedPartBehind(const WatchedValue& watched) const
{
    return m_allocation.isHeadOfFramedPart(m_block) && !m_allocation.isInFramedPart(watched.block);
}

void CollectorRulesChecker::pass(const Step& step)
{
    switch (step.kind) {
    case StepKind::Execute:
        execute(step);
        return;
    case StepKind::Move:
        put(step.destination, valueIn(step.sources[0]));
        return;
    case StepKind::Reload:
    case StepKind::Materialize:
        put(step.destination, step.operation);
        return;
    case StepKind::Swap: {
        const Operation* endsInSource = valueIn(step.destination);
        put(step.destination, valueIn(step.sources[0]));
        put(step.sources[0], endsInSource);
        return;
    }
    case StepKind::Save: {
        SpillIndex spill = step.destination.isSpill() ? step.destination.spillIndex() : noSpill;
        if (spill < m_spills.size() && m_spills[spill].isSaveInRareRegion && step.operation && valueIn(step.sources[0]) == step.operation)
            m_saveOf[step.operation->index()] = spill;
        return;
    }
    case StepKind::KeepPointer: {
        uint32_t watched = step.operation ? m_watchedOf[step.operation->index()] : none;
        if (watched == none || !step.destination.isSpill())
            return;
        bool isKeptInFramedPartAlone = standsAtHeadOfFramedPartBehind(m_watched[watched]);
        if (followsDefinitionOf(m_watched[watched]) || isKeptInFramedPartAlone) {
            m_watched[watched].pointerBeside = step.destination.spillIndex();
            m_watched[watched].pointerIsKeptInFramedPartAlone = isKeptInFramedPartAlone;
            if (isKeptInFramedPartAlone)
                m_pointersKeptAtHeads.append(m_arena, PointerKeptAtHead { watched, m_block });
        } else if (m_order.of(m_block).isRare() && m_allocation.hasFramedPart() && !m_allocation.isInFramedPart(m_block) && !m_allocation.isInFramedPart(m_watched[watched].block)) {
            if (m_rareBlockThatKeepsPointers != m_block) {
                m_rareBlockThatKeepsPointers = m_block;
                m_pointersKeptInRareBlock.shrink(0);
            }
            m_pointersKeptInRareBlock.append(m_arena, watched);
            m_watched[watched].pointerBeside = step.destination.spillIndex();
            m_watched[watched].pointerIsKeptInFramedPartAlone = true;
        }
        return;
    }
    }
}

void CollectorRulesChecker::execute(const Step& step)
{
    const Operation* operation = step.operation;
    if (!operation)
        return;

    const PatchOperation* patch = operation->as<PatchOperation>();
    RegisterMask overwritten = patch && patch->opcode() == Patch ? patch->earlyClobberedMask() | patch->lateClobberedMask() : 0;
    std::span<const Location> results;
    if (step.patchAssignment != UINT32_MAX) {
        const PatchAssignment& assignment = m_allocation.patchAssignment(step.patchAssignment);
        overwritten |= assignment.gpScratch | assignment.fpScratch;
        if (patch) {
            results = assignment.locations.first(std::min<size_t>(m_proc.resultCount(patch->type()), assignment.locations.size()));
            if (patch->opcode() == Patch && !patch->onlyKeepsChildrenAlive)
                overwritten |= ~assignment.usedRegisters;
        }
    }
    if (patch && patch->isSuspension())
        overwritten |= ~m_registersKeptAtSuspensions;
    clearRegisters(overwritten);

    if (!patch) {
        put(step.destination, operation);
        return;
    }
    for (Location result : results)
        put(result, patch->type().isTuple() ? nullptr : patch);

    if (patch->opcode() != Patch || (!patch->effects.mayCollect && !patch->isSuspension()))
        return;
    bool isAtHead = patch->owner() != m_block || m_liveness.isSunk(patch);
    checkSafepoint({ patch, (isAtHead ? m_order.headOf(m_block) : m_order.earlyPositionOf(patch)) + 1 });
}

void CollectorRulesChecker::checkSafepoint(const Safepoint& safepoint)
{
    if (safepoint.patch->isSuspension() && !checkOperandsOfSuspension(safepoint))
        return;

    uint32_t block = m_order.of(m_block).orderIndex;
    uint32_t* link = &m_firstLastReadIn[block];
    while (*link != none) {
        LastRead& read = m_lastReads[*link];
        if (read.position <= safepoint.late) {
            *link = read.nextInBlock;
            continue;
        }
        if (!checkAcross(m_watched[read.watched], safepoint))
            return;
        link = &read.nextInBlock;
    }
    for (uint32_t index = m_firstLiveAtEndOf[block]; index != none; index = m_liveAtEnds[index].nextOfBlock) {
        const LiveAtEnd& live = m_liveAtEnds[index];
        for (uint64_t bits = live.bits; bits; bits &= bits - 1) {
            if (!checkAcross(m_watched[m_watchedAcrossBlocks[live.firstAcrossBlocks + std::countr_zero(bits)]], safepoint))
                return;
        }
    }
}

bool CollectorRulesChecker::checkOperandsOfSuspension(const Safepoint& safepoint)
{
    const PatchOperation* suspension = safepoint.patch;
    for (unsigned child = 0; child < suspension->numberOfOperands(); ++child) {
        const Operation* operand = suspension->operands()[child];
        const ValueRep& constraint = suspension->constraintOf(child);
        if (!constraint.isLate() || operand->hasNoPosition())
            continue;
        if (isFrameAddress(operand))
            return fail(FailureKind::FrameAddressAcrossSuspension, operand);
        if (constraint.kind() != ValueRep::LateColdAny)
            continue;
        m_rootOfSuspension[operand->index()] = suspension->index();
        if (suspension->effects.mayCollect && needsPointerBeside(operand) && !checkAcross(operand, safepoint))
            return false;
    }
    return true;
}

bool CollectorRulesChecker::checkAcross(const Operation* value, const Safepoint& safepoint)
{
    bool isSuspension = safepoint.patch->isSuspension();
    if (isSuspension && m_isFrameAddress.get(value->index()))
        return fail(FailureKind::FrameAddressAcrossSuspension, value);
    if (isSuspension && m_joinsInnerPointers.get(value->index()))
        return fail(FailureKind::InnerPointerWithoutOwner, value);
    if (m_isNumberInAddress.get(value->index()))
        return fail(FailureKind::NarrowReferenceWithoutPointer, value);

    if (!needsPointerBeside(value) && holdsCompressedPointer(value)) {
        bool everyPointerIsHeld = true;
        forEachPointerBehindCompressedWord(value, [&](const Operation* pointer) {
            everyPointerIsHeld &= isPointerHeldAcross(pointer, safepoint);
        });
        return everyPointerIsHeld || !safepoint.patch->effects.mayCollect || fail(FailureKind::NarrowReferenceWithoutPointer, value);
    }

    const Operation* keeper = value;
    while (const Operation* next = keeperOf(keeper))
        keeper = next;

    bool isKept;
    if (needsPointerBeside(keeper)) {
        uint32_t watched = m_watchedOf[keeper->index()];
        bool hasPointer = watched != none && spillHolds(m_watched[watched].pointerBeside, keeper, true, safepoint)
            && (!m_watched[watched].pointerIsKeptInFramedPartAlone || (m_rareBlockThatKeepsPointers == m_block && std::ranges::find(m_pointersKeptInRareBlock, watched) != m_pointersKeptInRareBlock.end()) || (m_allocation.isInFramedPart(m_block) && m_allocation.everyHeadOfFramedPartAbove(m_block, [&](const Allocation::HeadOfFramedPart& head) {
                return std::ranges::any_of(m_pointersKeptAtHeads, [&](const PointerKeptAtHead& kept) {
                    return kept.watched == watched && kept.head == head.block;
                });
            })));
        isKept = (hasPointer || !safepoint.patch->effects.mayCollect) && (!isSuspension || isRootOf(safepoint.patch, keeper));
    } else
        isKept = keeper == value || keeper->has(OperationFlag::NamesPermanentCell) || isHeld(keeper, safepoint);
    if (isKept)
        return true;
    return fail(value->has(OperationFlag::IsInnerPointer) ? FailureKind::InnerPointerWithoutOwner : FailureKind::NarrowReferenceWithoutPointer, value);
}

bool CollectorRulesChecker::spillHolds(SpillIndex spill, const Operation* value, bool holdsPointer, const Safepoint& safepoint) const
{
    if (spill >= m_spills.size() || m_spills[spill].isDeadSlot)
        return false;
    const SpillFacts& facts = m_spills[spill];
    if (facts.value != value || facts.isPointerBesideNarrowReference != holdsPointer || facts.begin > safepoint.late || safepoint.late > facts.end)
        return false;
    if (facts.isStoredAtHeadOfFramedPart) {
        bool everyHeadAboveSavesIt = m_allocation.isInFramedPart(m_block) && m_allocation.everyHeadOfFramedPartAbove(m_block, [&](const Allocation::HeadOfFramedPart& head) {
            for (uint32_t index = head.beginOfSteps; index < head.endOfSteps; ++index) {
                if (m_allocation.step(index).destination == Location::spill(spill))
                    return true;
            }
            return false;
        });
        if (!everyHeadAboveSavesIt)
            return false;
    }
    if (!safepoint.patch->isSuspension())
        return true;
    std::span<PatchOperation* const> suspensions = m_allocation.suspensions();
    auto listed = std::partition_point(suspensions.begin(), suspensions.end(), [&](const PatchOperation* candidate) {
        return m_order.latePositionOf(candidate) < safepoint.late;
    });
    return listed != suspensions.end() && *listed == safepoint.patch && m_allocation.liveSpillsAt(static_cast<uint32_t>(listed - suspensions.begin())).get(spill);
}

bool CollectorRulesChecker::isHeld(const Operation* value, const Safepoint& safepoint) const
{
    for (RegisterMask registers = m_registersThatHoldValues; registers; registers &= registers - 1) {
        if (m_valueIn[std::countr_zero(registers)] == value)
            return true;
    }
    return spillHolds(m_allocation.spillOf(value), value, false, safepoint) || spillHolds(m_saveOf[value->index()], value, false, safepoint);
}

bool CollectorRulesChecker::run()
{
    findFrameAddresses();
    findJoinsOfInnerPointers();
    findNumbersInAddresses();
    findWatchedValues();
    if (m_reads.isEmpty())
        return true;
    findLiveness();

    for (const Block* block : m_order.blocksInOrder()) {
        const BlockSteps& range = m_allocation.stepsOf(block);
        enter(block);
        passSteps(range.begin, range.end);
        passSteps(range.beginOfEdgeMoves, range.endOfEdgeMoves);
        passSteps(range.terminator, range.terminator + 1);
        if (m_failed)
            return false;
    }
    return true;
}

bool checkReferences(Procedure& proc)
{
    CollectorRulesChecker checker(proc);
    return checker.run();
}

} } } // namespace JSC::AOT::Machine

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
