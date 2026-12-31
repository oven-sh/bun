/*
 * Copyright (C) 2016-2022, 2026 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "BlockDirectory.h"
#include "JSCast.h"
#include "MarkedBlock.h"
#include "MarkedSpace.h"
#include "Scribble.h"
#include "SuperSampler.h"
#include "VM.h"
#include <wtf/Vector.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

inline unsigned MarkedBlock::Handle::cellsPerBlock()
{
    return MarkedSpace::blockPayload / cellSize();
}

inline bool MarkedBlock::isNewlyAllocatedStale() const
{
    return header().m_newlyAllocatedVersion != space()->newlyAllocatedVersion();
}

inline bool MarkedBlock::hasAnyNewlyAllocated()
{
    return !isNewlyAllocatedStale();
}

inline JSC::Heap* MarkedBlock::heap() const
{
    return &vm().heap;
}

inline MarkedSpace* MarkedBlock::space() const
{
    return &heap()->objectSpace();
}

inline MarkedSpace* MarkedBlock::Handle::space() const
{
    return &heap()->objectSpace();
}

inline bool MarkedBlock::staleMarksStillRecordSurvivors(HeapVersion markingVersion)
{
    return staleMarksStillRecordSurvivors(header().m_markingVersion, markingVersion);
}

inline bool MarkedBlock::staleMarksStillRecordSurvivors(HeapVersion myMarkingVersion, HeapVersion markingVersion)
{
    // Whether this block's stale marks still record the survivors. Only during a Full
    // collection, whose Begin made them stale:
    // - Exactly one version behind: yes. These are the marks made since the previous Full
    //   collection began, which are the survivors. That includes a block this collection's
    //   version wrap reset to nullVersion, one behind initialVersion; a new block counts
    //   too in that collection, which is harmless, since its marks are clear.
    // - Anything older: no. The block has no survivors.
    // An Eden collection does not advance the marking version, so marks stale then
    // predate the last Full collection. Between collections, marks one version behind
    // mean the last Full collection did not mark that block. Neither records survivors.
    ASSERT(space()->isMarking());
    if (heap()->collectionScope() != CollectionScope::Full)
        return false;
    return MarkedSpace::nextVersion(myMarkingVersion) == markingVersion;
}

inline bool MarkedBlock::Handle::isAllocated()
{
    m_directory->assertMayAccessBitsUnlocked();
    return m_directory->isAllocated(this);
}

// Whether the cell survived the last collection or was allocated after it. Cells the last
// collection found unreachable are dead: not live, even though their memory is not freed
// until the block is swept. Must not be called while the block is free-listed.
#if ASAN_ENABLED
inline bool MarkedBlock::Handle::hasRedZoneCells()
{
    return Options::runsCompiledImage();
}

inline bool MarkedBlock::Handle::isRedZoneCell(const void* cell)
{
    return hasRedZoneCells() && (block().candidateAtomNumber(cell) - m_startAtom) / m_atomsPerCell % 2;
}
#endif

ALWAYS_INLINE bool MarkedBlock::Handle::isLive(HeapVersion markingVersion, HeapVersion newlyAllocatedVersion, bool isMarking, const HeapCell* cell)
{
    // Besides the bits, isLive() relies on no allocator having the block free-listed, which holds only while the caller
    // is the one thread with access or the world is stopped.
    m_directory->assertMayAccessBitsUnlocked();
#if ASAN_ENABLED
    if (isRedZoneCell(cell))
        return false;
#endif
    if (m_directory->isAllocated(this))
        return true;

    // We need to do this while holding the lock because marks might be stale. In that case, newly
    // allocated will not yet be valid. Consider this interleaving.
    //
    // One thread is doing this:
    //
    // 1) IsLiveChecksNewlyAllocated: We check if newly allocated is valid. If it is valid, and the bit is
    //    set, we return true. Let's assume that this executes atomically. It doesn't have to in general,
    //    but we can assume that for the purpose of seeing this bug.
    //
    // 2) IsLiveChecksMarks: Having failed that, we check the mark bits. This step implies the rest of
    //    this function. It happens under a lock so it's atomic.
    //
    // Another thread is doing:
    //
    // 1) ResetStaleMarks: This is the entire resetStaleMarks function, and let's say it's atomic. It
    //    sorta is since it holds a lock, but that doesn't actually make it atomic with respect to
    //    IsLiveChecksNewlyAllocated, since that does not hold a lock in our scenario.
    //
    // The harmful interleaving happens if we start out with a block that has stale mark bits that
    // nonetheless still record survivors (staleMarksStillRecordSurvivors()). The interleaving is
    // just:
    //
    // IsLiveChecksNewlyAllocated AboutToMarkSlow IsLiveChecksMarks
    //
    // We started with valid marks but invalid newly allocated. So, the first part doesn't think that
    // anything is live, but dutifully drops down to the marks step. But in the meantime, we clear the
    // mark bits and transfer their contents into newlyAllocated. So IsLiveChecksMarks also sees nothing
    // live. Ooops!
    //
    // Fortunately, since this is just a read critical section, we can use a CountingLock.
    //
    // Probably many users of CountingLock could use its lambda-based and locker-based APIs. But here, we
    // need to ensure that everything is ALWAYS_INLINE. It's hard to do that when using lambdas. It's
    // more reliable to write it inline instead. Empirically, it seems like how inline this is has some
    // impact on perf - around 2% on splay if you get it wrong.

    MarkedBlock& block = this->block();
    MarkedBlock::Header& header = block.header();

    auto count = header.m_lock.tryOptimisticFencelessRead();
    if (count.value) {
        Dependency fenceBefore = Dependency::fence(count.input);
        MarkedBlock& fencedBlock = *fenceBefore.consume(&block);
        MarkedBlock::Header& fencedHeader = fencedBlock.header();
        MarkedBlock::Handle* fencedThis = fenceBefore.consume(this);

        ASSERT_UNUSED(fencedThis, !fencedThis->isFreeListed());

        HeapVersion myNewlyAllocatedVersion = fencedHeader.m_newlyAllocatedVersion;
        if (myNewlyAllocatedVersion == newlyAllocatedVersion) {
            bool result = fencedBlock.isNewlyAllocated(cell);
            if (header.m_lock.fencelessValidate(count.value, Dependency::fence(result)))
                return result;
        } else {
            HeapVersion myMarkingVersion = fencedHeader.m_markingVersion;
            if (myMarkingVersion != markingVersion
                && (!isMarking || !fencedBlock.staleMarksStillRecordSurvivors(myMarkingVersion, markingVersion))) {
                if (header.m_lock.fencelessValidate(count.value, Dependency::fence(myMarkingVersion)))
                    return false;
            } else {
                bool result = fencedHeader.m_marks.get(block.atomNumber(cell));
                if (header.m_lock.fencelessValidate(count.value, Dependency::fence(result)))
                    return result;
            }
        }
    }

    Locker locker { header.m_lock };

    ASSERT(!isFreeListed());

    HeapVersion myNewlyAllocatedVersion = header.m_newlyAllocatedVersion;
    if (myNewlyAllocatedVersion == newlyAllocatedVersion)
        return block.isNewlyAllocated(cell);

    if (block.areMarksStale(markingVersion)) {
        // Both of these cases mean nothing survived the last collection, and since
        // m_newlyAllocated is not current, nothing has been allocated in the block since
        // either: the cell is not live.
        if (!isMarking)
            return false;
        if (!block.staleMarksStillRecordSurvivors(markingVersion))
            return false;
    }

    return header.m_marks.get(block.atomNumber(cell));
}

inline bool MarkedBlock::Handle::isLiveCell(HeapVersion markingVersion, HeapVersion newlyAllocatedVersion, bool isMarking, const void* p)
{
    if (!m_block->isAtom(p))
        return false;
    return isLive(markingVersion, newlyAllocatedVersion, isMarking, static_cast<const HeapCell*>(p));
}

inline bool MarkedBlock::Handle::isLive(const HeapCell* cell)
{
    return isLive(space()->markingVersion(), space()->newlyAllocatedVersion(), space()->isMarking(), cell);
}

inline bool MarkedBlock::Handle::isLiveCell(const void* p)
{
    return isLiveCell(space()->markingVersion(), space()->newlyAllocatedVersion(), space()->isMarking(), p);
}

inline bool MarkedBlock::Handle::areMarksStaleForSweep()
{
    return marksMode() == MarksStale;
}

template<typename Func>
ALWAYS_INLINE void MarkedBlock::Handle::forEachFreeIntervalByWord(const WTF::BitSet<atomsPerBlock>& live, NOESCAPE const Func& func)
{
    auto words = live.storage();
    using Word = std::remove_cvref_t<decltype(words[0])>;
    constexpr unsigned wordSize = sizeof(Word) * 8;
    ASSERT(m_atomsPerCell < wordSize);

    bool validatesIntervals = ASSERT_ENABLED || Options::verifyGC();
    Vector<std::pair<unsigned, unsigned>, 16> intervals;
    auto didFindInterval = [&](unsigned begin, unsigned end) ALWAYS_INLINE_LAMBDA {
        if (validatesIntervals) [[unlikely]]
            intervals.append({ begin, end - begin });
        func(begin, end - begin);
    };

    Word everyCell = 1;
    for (unsigned shift = m_atomsPerCell; shift < wordSize; shift *= 2)
        everyCell |= everyCell << shift;
    unsigned remainder = wordSize % m_atomsPerCell;
    unsigned offset = m_startAtom % wordSize;
    Word precedingCellsInLastWord = static_cast<Word>(1) << offset;
    unsigned intervalBegin = m_startAtom;
    for (unsigned i = m_startAtom / wordSize; i < words.size(); ++i) {
        Word word = words[i];
        Word precedingCellIsAlive = word << m_atomsPerCell | precedingCellsInLastWord;
        precedingCellsInLastWord = word >> (wordSize - m_atomsPerCell);
        for (Word changes = (word ^ precedingCellIsAlive) & everyCell << offset; changes; changes &= changes - 1) {
            unsigned bit = WTF::ctz(changes);
            unsigned index = i * wordSize + bit;
            if (word >> bit & 1)
                didFindInterval(intervalBegin, index);
            else
                intervalBegin = index;
        }
        if (offset >= m_atomsPerCell)
            offset %= m_atomsPerCell;
        offset = offset >= remainder ? offset - remainder : offset + m_atomsPerCell - remainder;
    }
    if (!live.get(endAtom - m_atomsPerCell))
        didFindInterval(intervalBegin, endAtom);

    if (validatesIntervals) [[unlikely]]
        validateFreeIntervals(live, intervals.span());
}

// The following has to be true for specialization to kick in:
//
// sweepMode == SweepToFreeList
// scribbleMode == DontScribble
// newlyAllocatedMode == DoesNotHaveNewlyAllocated
//
// emptyMode = IsEmpty
//     destructionMode = DoesNotNeedDestruction
//         marksMode = MarksNotStale (1)
//         marksMode = MarksStale (2)
// emptyMode = NotEmpty
//     destructionMode = DoesNotNeedDestruction
//         marksMode = MarksNotStale (3)
//         marksMode = MarksStale (4)
//     destructionMode = NeedsDestruction
//         marksMode = MarksNotStale (5)
//         marksMode = MarksStale (6)
//
// Only the DoesNotNeedDestruction one should be specialized by MarkedBlock.

template<bool specialize, MarkedBlock::Handle::EmptyMode specializedEmptyMode, MarkedBlock::Handle::SweepMode specializedSweepMode, MarkedBlock::Handle::SweepDestructionMode specializedDestructionMode, MarkedBlock::Handle::ScribbleMode specializedScribbleMode, MarkedBlock::Handle::NewlyAllocatedMode specializedNewlyAllocatedMode, MarkedBlock::Handle::MarksMode specializedMarksMode, typename DestroyFunc>
void MarkedBlock::Handle::specializedSweep(FreeList* freeList, MarkedBlock::Handle::EmptyMode emptyMode, MarkedBlock::Handle::SweepMode sweepMode, MarkedBlock::Handle::SweepDestructionMode destructionMode, MarkedBlock::Handle::ScribbleMode scribbleMode, MarkedBlock::Handle::NewlyAllocatedMode newlyAllocatedMode, MarkedBlock::Handle::MarksMode marksMode, NOESCAPE const DestroyFunc& destroyFunc)
{
    constexpr bool verbose = false;
    if (specialize) {
        emptyMode = specializedEmptyMode;
        sweepMode = specializedSweepMode;
        destructionMode = specializedDestructionMode;
        scribbleMode = specializedScribbleMode;
        newlyAllocatedMode = specializedNewlyAllocatedMode;
        marksMode = specializedMarksMode;
    }

    RELEASE_ASSERT(!(destructionMode == BlockHasNoDestructors && sweepMode == SweepOnly));

    SuperSamplerScope superSamplerScope(false);

    MarkedBlock& block = this->block();
    MarkedBlock::Header& header = block.header();

    dataLogLnIf(verbose, RawPointer(this), "/", RawPointer(&block), ": MarkedBlock::Handle::specializedSweep!");

    unsigned cellSize = this->cellSize();
    char* payloadEnd = std::bit_cast<char*>(block.atoms() + numberOfAtoms);
    char* payloadBegin = std::bit_cast<char*>(block.atoms() + m_startAtom);
    RELEASE_ASSERT(static_cast<size_t>(payloadEnd - payloadBegin) <= payloadSize, payloadBegin, payloadEnd, &block, cellSize, m_startAtom);

    VM& vm = this->vm();
    bool isMarking = space()->isMarking();
    uint64_t secret = vm.heapRandom().getUint64();

    // Cells in a page that was decommitted after an earlier sweep read as zapped. Reading them would only fault the page back in.
    // A block with such pages is never swept by a specialized instantiation (see finishSweepKnowingHeapCellType), so those test nothing per cell.
    uint16_t zeroPages = specialize ? 0 : m_zeroPagesDuringSweep;
    ASSERT(zeroPages == m_zeroPagesDuringSweep || destructionMode == BlockHasNoDestructors);
    unsigned logPageSize = zeroPages ? WTF::ctz(WTF::pageSize()) : 0;
    auto destroy = [&] (void* cell) {
        if constexpr (!specialize) {
            if (zeroPages) [[unlikely]] {
                if (zeroPages & (1u << ((std::bit_cast<char*>(cell) - std::bit_cast<char*>(&block)) >> logPageSize)))
                    return;
            }
        }
        JSCell* jsCell = static_cast<JSCell*>(cell);
        if (!jsCell->isZapped()) {
            destroyFunc(vm, jsCell);
            jsCell->zap(HeapCell::Destruction);
        }
    };

    auto setBits = [&] (bool isEmpty) ALWAYS_INLINE_LAMBDA {
        Locker locker { m_directory->bitvectorLock().mutate() };
        m_directory->assertInUse(index());
        m_directory->setIsEmpty(index(), sweepMode != SweepToFreeList && isEmpty);
        ASSERT_IMPLIES(destructionMode == BlockHasDestructors, m_directory->isDestructible(index()));
        if (destructionMode == BlockHasDestructors) {
            bool mayStillNeedDestruction = m_attributes.destruction == DestructionMode::MayNeedDestruction && !isEmpty;
            if (!mayStillNeedDestruction)
                m_directory->setIsDestructible(index(), false);
        }
        bool wasUnswept = m_directory->testAndClearIsUnswept(index());
        if (sweepMode == SweepToFreeList) {
            m_isFreeListed = true;
            m_directory->setIsEden(index(), true);
        }
        return wasUnswept;
    };

    if (emptyMode == IsEmpty || (marksMode != MarksNotStale && newlyAllocatedMode != HasNewlyAllocated)) {
        // This is an incredibly powerful assertion that checks the sanity of our block bits.
        if (marksMode == MarksNotStale && !header.m_marks.isEmpty()) [[unlikely]] {
            WTF::dataFile().atomically(
                [&] (PrintStream& out) {
                    out.print("Block ", RawPointer(&block), ": marks not empty!\n");
                    out.print("Block lock is held: ", header.m_lock.isHeld(), "\n");
                    out.print("Marking version of block: ", header.m_markingVersion, "\n");
                    out.print("Marking version of heap: ", space()->markingVersion(), "\n");
                    UNREACHABLE_FOR_PLATFORM();
                });
        }

        // We only want to discard the newlyAllocated bits if we're creating a FreeList,
        // otherwise we would lose information on what's currently alive.
        if (sweepMode == SweepToFreeList && newlyAllocatedMode == HasNewlyAllocated)
            header.m_newlyAllocatedVersion = MarkedSpace::nullVersion;

        bool wasUnswept = setBits(true);
        if (isMarking)
            header.m_lock.unlock();
        if (destructionMode == BlockHasDestructors) {
            if (wasUnswept) {
                for (char* cell = payloadBegin; cell < payloadEnd; cell += cellSize)
                    destroy(cell);
            }
        }
        if (sweepMode == SweepToFreeList) {
            if (scribbleMode == Scribble) [[unlikely]]
                scribble(payloadBegin, payloadEnd - payloadBegin);
#if ASAN_ENABLED
            if (hasRedZoneCells()) {
                FreeCell* cursor = nullptr;
                size_t freedBytes = 0;
                for (char* cell = payloadBegin; cell < payloadEnd; cell += cellSize) {
                    if (isRedZoneCell(cell)) {
                        std::bit_cast<HeapCell*>(cell)->zap(HeapCell::StopAllocating);
                        continue;
                    }
                    if (cursor)
                        cursor->setNext(reinterpret_cast_ptr<FreeCell*>(cell), cellSize, secret);
                    cursor = reinterpret_cast_ptr<FreeCell*>(cell);
                    freedBytes += cellSize;
                }
                cursor->makeLast(cellSize, secret);
                freeList->initialize(reinterpret_cast_ptr<FreeCell*>(payloadBegin), secret, freedBytes);
                return;
            }
#endif
            FreeCell* interval = reinterpret_cast_ptr<FreeCell*>(payloadBegin);
            interval->makeLast(payloadEnd - payloadBegin, secret);
            freeList->initialize(interval, secret, payloadEnd - payloadBegin);
        }
        dataLogLnIf(verbose, "Quickly swept block ", RawPointer(this), " with cell size ", cellSize, " and attributes ", m_attributes, ": ", pointerDump(freeList), " isMarking: ", isMarking, " sweepMode: ", sweepMode);
        return;
    }

    WTF::BitSet<atomsPerBlock> live;
    if (marksMode == MarksNotStale && newlyAllocatedMode == HasNewlyAllocated) {
        live = header.m_marks;
        live.merge(header.m_newlyAllocated);
    } else if (marksMode == MarksNotStale)
        live = header.m_marks;
    else
        live = header.m_newlyAllocated;

    // We only want to discard the newlyAllocated bits if we're creating a FreeList,
    // otherwise we would lose information on what's currently alive.
    if (sweepMode == SweepToFreeList && newlyAllocatedMode == HasNewlyAllocated)
        header.m_newlyAllocatedVersion = MarkedSpace::nullVersion;

    bool wasUnswept = setBits(false);

    // We captured a snapshot of liveness information, so we no longer need to hold a lock!
    // Only thing we need at this point is just |live| BitSet.
    if (isMarking)
        header.m_lock.unlock();

    auto sweepBlock = [&]<bool needsDestruction, bool scansByWord>() ALWAYS_INLINE_LAMBDA {
        size_t freedBytes = 0;
        FreeCell* head = nullptr;
        FreeCell* cursor = nullptr;
        size_t cursorIntervalBytes = 0;
        auto pushInterval = [&](FreeCell* cell, size_t intervalBytes) {
            if constexpr (needsDestruction) {
                for (char* target = std::bit_cast<char*>(cell); target < (std::bit_cast<char*>(cell) + intervalBytes); target += cellSize)
                    destroy(target);
            }

            if (sweepMode == SweepToFreeList) {
                if (scribbleMode == Scribble) [[unlikely]]
                    scribble(cell, intervalBytes);

                auto append = [&](FreeCell* interval, size_t bytes) {
                    if (!head)
                        head = interval;

                    if (cursor) [[likely]]
                        cursor->setNext(interval, cursorIntervalBytes, secret);

                    cursor = interval;
                    cursorIntervalBytes = bytes;
                    freedBytes += bytes;
                };
#if ASAN_ENABLED
                if (hasRedZoneCells()) {
                    for (char* target = std::bit_cast<char*>(cell); target < (std::bit_cast<char*>(cell) + intervalBytes); target += cellSize) {
                        if (isRedZoneCell(target))
                            std::bit_cast<HeapCell*>(target)->zap(HeapCell::StopAllocating);
                        else
                            append(std::bit_cast<FreeCell*>(target), cellSize);
                    }
                    return;
                }
#endif
                append(cell, intervalBytes);
            }
        };

        if constexpr (scansByWord) {
            forEachFreeIntervalByWord(live, [&](unsigned firstAtom, unsigned numberOfAtoms) ALWAYS_INLINE_LAMBDA {
                pushInterval(std::bit_cast<FreeCell*>(&block.atoms()[firstAtom]), numberOfAtoms * atomSize);
            });
        } else {
            unsigned potentiallyFreeCell = m_startAtom;
            auto handleLiveCell = [&](unsigned index) {
                ASSERT(!((index - m_startAtom) % m_atomsPerCell));
                if (potentiallyFreeCell != index) {
                    FreeCell* cell = std::bit_cast<FreeCell*>(&block.atoms()[potentiallyFreeCell]);
                    pushInterval(cell, (index - potentiallyFreeCell) * atomSize);
                }
                potentiallyFreeCell = index + m_atomsPerCell;
            };
            live.forEachSetBit([&](unsigned index) {
                handleLiveCell(index);
            });
            handleLiveCell(endAtom);
        }

        if (sweepMode == SweepToFreeList) {
            if (cursor)
                cursor->makeLast(cursorIntervalBytes, secret);
            freeList->initialize(head, secret, freedBytes);
        }
    };

    constexpr unsigned wordSize = sizeof(WTF::BitSet<atomsPerBlock>::WordType) * 8;
    constexpr int minMarkCountForWordScan = 48;
    if (marksMode == MarksNotStale && Options::runsCompiledImage() && m_atomsPerCell < wordSize && header.m_biasedMarkCount - header.m_markCountBias >= minMarkCountForWordScan) {
        if (destructionMode == BlockHasNoDestructors || !wasUnswept)
            sweepBlock.template operator()</* needsDestruction */ false, /* scansByWord */ true>();
        else
            sweepBlock.template operator()</* needsDestruction */ true, /* scansByWord */ true>();
    } else if (destructionMode == BlockHasNoDestructors || !wasUnswept)
        sweepBlock.template operator()</* needsDestruction */ false, /* scansByWord */ false>();
    else
        sweepBlock.template operator()</* needsDestruction */ true, /* scansByWord */ false>();

    dataLogLnIf(verbose, "Slowly swept block ", RawPointer(&block), " with cell size ", cellSize, " and attributes ", m_attributes, ": ", pointerDump(freeList), " isMarking: ", isMarking, " sweepMode: ", sweepMode);
}

template<typename DestroyFunc>
void MarkedBlock::Handle::finishSweepKnowingHeapCellType(FreeList* freeList, NOESCAPE const DestroyFunc& destroyFunc)
{
    SweepMode sweepMode = freeList ? SweepToFreeList : SweepOnly;
    SweepDestructionMode destructionMode = this->sweepDestructionMode();
    EmptyMode emptyMode = this->emptyMode();
    ScribbleMode scribbleMode = this->scribbleMode();
    NewlyAllocatedMode newlyAllocatedMode = this->newlyAllocatedMode();
    MarksMode marksMode = this->marksMode();

    auto trySpecialized = [&] () -> bool {
        // Decided once per block: the sweep that skips cells in decommitted pages is the unspecialized one.
        if (m_zeroPagesDuringSweep) [[unlikely]]
            return false;
        if (scribbleMode != DontScribble)
            return false;
        if (newlyAllocatedMode != DoesNotHaveNewlyAllocated)
            return false;
        if (destructionMode != BlockHasDestructors)
            return false;

        switch (emptyMode) {
        case IsEmpty:
            switch (sweepMode) {
            case SweepOnly:
                switch (marksMode) {
                case MarksNotStale:
                    specializedSweep<true, IsEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale>(freeList, IsEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale, destroyFunc);
                    return true;
                case MarksStale:
                    specializedSweep<true, IsEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale>(freeList, IsEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale, destroyFunc);
                    return true;
                }
                RELEASE_ASSERT_NOT_REACHED();
            case SweepToFreeList:
                switch (marksMode) {
                case MarksNotStale:
                    specializedSweep<true, IsEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale>(freeList, IsEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale, destroyFunc);
                    return true;
                case MarksStale:
                    specializedSweep<true, IsEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale>(freeList, IsEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale, destroyFunc);
                    return true;
                }
            }
            RELEASE_ASSERT_NOT_REACHED();
        case NotEmpty:
            switch (sweepMode) {
            case SweepOnly:
                switch (marksMode) {
                case MarksNotStale:
                    specializedSweep<true, NotEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale>(freeList, NotEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale, destroyFunc);
                    return true;
                case MarksStale:
                    specializedSweep<true, NotEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale>(freeList, NotEmpty, SweepOnly, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale, destroyFunc);
                    return true;
                }
                RELEASE_ASSERT_NOT_REACHED();
            case SweepToFreeList:
                switch (marksMode) {
                case MarksNotStale:
                    specializedSweep<true, NotEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale>(freeList, NotEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksNotStale, destroyFunc);
                    return true;
                case MarksStale:
                    specializedSweep<true, NotEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale>(freeList, NotEmpty, SweepToFreeList, BlockHasDestructors, DontScribble, DoesNotHaveNewlyAllocated, MarksStale, destroyFunc);
                    return true;
                }
            }
        }

        return false;
    };

    if (trySpecialized())
        return;

    // The template arguments don't matter because the first one is false.
    specializedSweep<false, IsEmpty, SweepOnly, BlockHasNoDestructors, DontScribble, HasNewlyAllocated, MarksStale>(freeList, emptyMode, sweepMode, destructionMode, scribbleMode, newlyAllocatedMode, marksMode, destroyFunc);
}

inline MarkedBlock::Handle::SweepDestructionMode MarkedBlock::Handle::sweepDestructionMode()
{
    if (m_attributes.destruction != DoesNotNeedDestruction)
        return BlockHasDestructors;
    return BlockHasNoDestructors;
}

inline bool MarkedBlock::Handle::isEmpty()
{
    m_directory->assertMayAccessBitsUnlocked();
    return m_directory->isEmpty(index());
}

inline bool MarkedBlock::Handle::isKnownToNeedDestruction()
{
    m_directory->assertMayAccessBitsUnlocked();
    return m_directory->isDestructible(index());
}

inline void MarkedBlock::Handle::noteNeedsDestruction()
{
    if (isKnownToNeedDestruction())
        return;
    Locker locker { m_directory->bitvectorLock().mutate() };
    m_directory->assertMayNotifyNeedsDestruction();
    m_directory->setIsDestructible(index(), true);
}

inline MarkedBlock::Handle::EmptyMode MarkedBlock::Handle::emptyMode()
{
    // It's not obvious, but this is the only way to know if the block is empty. It's the only
    // bit that captures these caveats:
    // - It's true when the block is freshly allocated.
    // - It's true if the block had been swept in the past, all destructors were called, and that
    //   sweep proved that the block is empty.
    return isEmpty() ? IsEmpty : NotEmpty;
}

inline MarkedBlock::Handle::ScribbleMode MarkedBlock::Handle::scribbleMode()
{
    return scribbleFreeCells() ? Scribble : DontScribble;
}

inline MarkedBlock::Handle::NewlyAllocatedMode MarkedBlock::Handle::newlyAllocatedMode()
{
    return block().hasAnyNewlyAllocated() ? HasNewlyAllocated : DoesNotHaveNewlyAllocated;
}

inline MarkedBlock::Handle::MarksMode MarkedBlock::Handle::marksMode()
{
    HeapVersion markingVersion = space()->markingVersion();
    bool marksAreUseful = !block().areMarksStale(markingVersion);
    if (space()->isMarking())
        marksAreUseful |= block().staleMarksStillRecordSurvivors(markingVersion);
    return marksAreUseful ? MarksNotStale : MarksStale;
}

template <typename Functor>
inline IterationStatus MarkedBlock::Handle::forEachLiveCell(NOESCAPE const Functor& functor)
{
    // FIXME: This is not currently efficient to use in the constraint solver because isLive() grabs a
    // lock to protect itself from concurrent calls to resetStaleMarks(). But we could get around this by
    // having this function grab the lock before and after the iteration, and check if the marking version
    // changed. If it did, just run again. Inside the loop, we only need to ensure that if a race were to
    // happen, we will just overlook objects. I think that because of how resetStaleMarks() does things,
    // a race ought to mean that it just returns false when it should have returned true - but this is
    // something that would have to be verified carefully.
    //
    // NOTE: Some users of forEachLiveCell require that their callback is called exactly once for
    // each live cell. We could optimize this function for those users by using a slow loop if the
    // block is in marks-mean-live mode. That would only affect blocks that had partial survivors
    // during the last collection and no survivors (yet) during this collection.
    //
    // https://bugs.webkit.org/show_bug.cgi?id=180315

    HeapCell::Kind kind = m_attributes.cellKind;
    for (size_t i = m_startAtom; i < endAtom; i += m_atomsPerCell) {
        HeapCell* cell = reinterpret_cast_ptr<HeapCell*>(&m_block->atoms()[i]);
        if (!isLive(cell))
            continue;

        if (functor(i, cell, kind) == IterationStatus::Done)
            return IterationStatus::Done;
    }
    return IterationStatus::Continue;
}

template <typename Functor>
inline IterationStatus MarkedBlock::Handle::forEachDeadCell(NOESCAPE const Functor& functor)
{
    HeapCell::Kind kind = m_attributes.cellKind;
    for (size_t i = m_startAtom; i < endAtom; i += m_atomsPerCell) {
        HeapCell* cell = reinterpret_cast_ptr<HeapCell*>(&m_block->atoms()[i]);
        if (isLive(cell))
            continue;

        if (functor(cell, kind) == IterationStatus::Done)
            return IterationStatus::Done;
    }
    return IterationStatus::Continue;
}

template <typename Functor>
inline IterationStatus MarkedBlock::Handle::forEachMarkedCell(NOESCAPE const Functor& functor)
{
    HeapCell::Kind kind = m_attributes.cellKind;
    MarkedBlock& block = this->block();
    bool areMarksStale = block.areMarksStale();
    WTF::loadLoadFence();
    if (areMarksStale)
        return IterationStatus::Continue;
    IterationStatus result = IterationStatus::Continue;
    block.header().m_marks.forEachSetBit([&](size_t i) ALWAYS_INLINE_LAMBDA {
        HeapCell* cell = reinterpret_cast_ptr<HeapCell*>(&m_block->atoms()[i]);
        result = functor(i, cell, kind);
        return result;
    });
    return result;
}

inline void MarkedBlock::Handle::shrink()
{
    m_weakSet.shrink();
}

inline size_t MarkedBlock::Handle::markCount()
{
    return m_block->markCount();
}

inline size_t MarkedBlock::Handle::size()
{
    return markCount() * cellSize();
}

inline void MarkedBlock::noteMarked()
{
    // This is racy by design. We don't want to pay the price of an atomic increment!
    // FIXME: We could probably make this relaxed atomics on Apple ARM64E since it's mostly free for those chips.
    MarkCountBiasType biasedMarkCount = header().m_biasedMarkCount;
    ++biasedMarkCount;
    header().m_biasedMarkCount = biasedMarkCount;
    if (!biasedMarkCount) [[unlikely]]
        noteMarkedSlow();
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
