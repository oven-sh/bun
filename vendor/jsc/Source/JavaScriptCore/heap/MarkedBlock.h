/*
 *  Copyright (C) 1999-2000 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2023 Apple Inc. All rights reserved.
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Lesser General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Lesser General Public License for more details.
 *
 *  You should have received a copy of the GNU Lesser General Public
 *  License along with this library; if not, write to the Free Software
 *  Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301  USA
 *
 */

#pragma once

#include <JavaScriptCore/CellAttributes.h>
#include <JavaScriptCore/DestructionMode.h>
#include <JavaScriptCore/HeapCell.h>
#include <JavaScriptCore/JSExportMacros.h>
#include <JavaScriptCore/WeakSet.h>
#include <algorithm>
#include <type_traits>
#include <wtf/Atomics.h>
#include <wtf/BitSet.h>
#include <wtf/CountingLock.h>
#include <wtf/DebugHeap.h>
#include <wtf/HashFunctions.h>
#include <wtf/IterationStatus.h>
#include <wtf/PageBlock.h>
#include <wtf/StdLibExtras.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class AlignedMemoryAllocator;    
class FreeList;
class Heap;
class JSCell;
class BlockDirectory;
class MarkedSpace;
class SlotVisitor;
class Subspace;

typedef uint32_t HeapVersion;

// A marked block is a page-aligned container for heap-allocated objects.
// Objects are allocated within cells of the marked block. For a given
// marked block, all cells have the same size. Objects smaller than the
// cell size may be allocated in the marked block, in which case the
// allocation suffers from internal fragmentation: wasted space whose
// size is equal to the difference between the cell size and the object
// size.
DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(MarkedBlock);
DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(MarkedBlockHandle);
class MarkedBlock {
    WTF_MAKE_NONCOPYABLE(MarkedBlock);
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(MarkedBlock, MarkedBlock);
    friend class LLIntOffsetsExtractor;
    friend struct VerifyMarked;

public:
    class Header;
    class Handle;
private:
    friend class Header;
    friend class Handle;
public:
    static constexpr size_t atomSize = 16; // bytes

    // Block size must be at least as large as the system page size.
    static constexpr size_t blockSize = std::max(16 * KB, CeilingOnPageSize);
    static_assert(hasOneBitSet(blockSize)); // blockSize must be a power of two.
    static_assert((WeakBlock::blockSize * 16) == 16 * KB);

    static constexpr size_t blockMask = ~(blockSize - 1);

    static constexpr size_t atomsPerBlock = blockSize / atomSize;

    using AtomNumberType = uint16_t;
    using MarkCountBiasType = std::make_signed_t<AtomNumberType>;
    static_assert(std::numeric_limits<MarkCountBiasType>::max() >= atomsPerBlock);

    static constexpr size_t maxNumberOfLowerTierPreciseCells = 8;
    static_assert(maxNumberOfLowerTierPreciseCells <= 256);
    
    static_assert(!(atomSize & (atomSize - 1)), "MarkedBlock::atomSize must be a power of two.");
    static_assert(!(blockSize & (blockSize - 1)), "MarkedBlock::blockSize must be a power of two.");

    struct VoidFunctor {
        typedef void ReturnType;
        void returnValue() { }
    };
    
    class CountFunctor {
    public:
        typedef size_t ReturnType;

        CountFunctor() : m_count(0) { }
        void count(size_t count) const { m_count += count; }
        ReturnType returnValue() const { return m_count; }

    private:
        // FIXME: This is mutable because we're using a functor rather than C++ lambdas.
        // https://bugs.webkit.org/show_bug.cgi?id=159644
        mutable ReturnType m_count;
    };

    class Handle {
        WTF_MAKE_NONCOPYABLE(Handle);
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(Handle, MarkedBlockHandle);
        friend class LLIntOffsetsExtractor;
        friend class MarkedBlock;
        friend struct VerifyMarked;
    public:
            
        ~Handle();
            
        MarkedBlock& block();
        MarkedBlock::Header& blockHeader();
            
        void* cellAlign(void*);
            
        bool isEmpty();
        bool isKnownToNeedDestruction();
        void noteNeedsDestruction();

        void lastChanceToFinalize();

        BlockDirectory* directory() const;
        NODELETE Subspace* subspace() const;
        AlignedMemoryAllocator* alignedMemoryAllocator() const;
        JSC::Heap* heap() const;
        inline MarkedSpace* space() const;
        VM& vm() const;
        WeakSet& weakSet();
            
        enum SweepMode { SweepOnly, SweepToFreeList };

        // Sweeping ensures that destructors get called and removes the block from the unswept
        // set. Sweeping to free list also removes the block from the empty set, if it was in that
        // set. Sweeping with SweepOnly may add this block to the empty set, if the block is found
        // to be empty. The free-list being null implies SweepOnly.
        //
        // Note that you need to make sure that the empty bit reflects reality. If it's not set
        // and the block is freshly created, then we'll make the mistake of running destructors in
        // the block. If it's not set and the block has nothing marked, then we'll make the
        // mistake of making a pop freelist rather than a bump freelist.
        // Takes bitvectorLock().mutate() itself, so callers must not hold it.
        void sweep(FreeList*);

#if ASAN_ENABLED
        void poisonDeadCells();
        void poisonDeadCellsIfUnswept();
        void unpoisonCells();
        // Every other cell is never allocated and stays poisoned.
        static bool hasRedZoneCells();
        bool isRedZoneCell(const void*);
        void poisonRedZoneCells();
#endif
        
        // This is to be called by Subspace.
        template<typename DestroyFunc>
        void finishSweepKnowingHeapCellType(FreeList*, NOESCAPE const DestroyFunc&);
        
        inline void shrink();
        // Return interior OS pages that hold no live cell to the OS (after a sweep-only sweep); re-commit them
        // before the block is handed to an allocator or freed. No-op when an OS page is not smaller than a block.
        void decommitUnusedPages(bool isFirstSweepSinceFullCollection);
        void recommitPages();
        unsigned numberOfDecommittedPages() const { return std::popcount(m_decommittedPages); }

        // While allocating from a free list, MarkedBlock temporarily has bogus
        // cell liveness data. To restore accurate cell liveness data, call one
        // of these functions:
        void didConsumeFreeList(); // Call this once you've allocated all the items in the free list.
        // ForGood is the heap-teardown path, where the caller sweeps every block immediately
        // afterwards and so has no use for the newly-allocated bitmap this would otherwise compute.
        enum class StopAllocatingMode : bool { Resumable, ForGood };
        void stopAllocating(const FreeList&, StopAllocatingMode = StopAllocatingMode::Resumable);
        void resumeAllocating(FreeList&); // Call this if you canonicalized a block for some non-collection related purpose.
            
        size_t cellSize();
        inline unsigned cellsPerBlock();

        CellAttributes attributes() const;
        DestructionMode destruction() const;
        bool needsDestruction() const;
        HeapCell::Kind cellKind() const;
            
        inline size_t markCount();
        inline size_t size();

        size_t backingStorageSize() { return std::bit_cast<uintptr_t>(end()) - std::bit_cast<uintptr_t>(pageStart()); }
        
        bool isAllocated();
        
        bool isLive(HeapVersion markingVersion, HeapVersion newlyAllocatedVersion, bool isMarking, const HeapCell*);
        inline bool isLiveCell(HeapVersion markingVersion, HeapVersion newlyAllocatedVersion, bool isMarking, const void*);

        bool isLive(const HeapCell*);
        bool isLiveCell(const void*);

        template <typename Functor> IterationStatus forEachCell(NOESCAPE const Functor&);
        template <typename Functor> inline IterationStatus forEachLiveCell(NOESCAPE const Functor&);
        template <typename Functor> inline IterationStatus forEachDeadCell(NOESCAPE const Functor&);
        template <typename Functor> inline IterationStatus forEachMarkedCell(NOESCAPE const Functor&);
            
        NODELETE JS_EXPORT_PRIVATE bool areMarksStale();
        bool areMarksStaleForSweep();
        
        void assertMarksNotStale();
            
        bool isFreeListed() const { return m_isFreeListed; }
        
        unsigned index() const { return m_index; }
        
        void removeFromDirectory();
        
        NODELETE void didAddToDirectory(BlockDirectory*, unsigned index);
        NODELETE void didRemoveFromDirectory();
        
        void* start() const LIFETIME_BOUND { return &m_block->atoms()[m_startAtom]; }
        void* end() const LIFETIME_BOUND { return &m_block->atoms()[endAtom]; }
        void* atomAt(size_t i) const LIFETIME_BOUND { return &m_block->atoms()[i]; }
        bool contains(void* p) const { return start() <= p && p < end(); }
        void* pageStart() const LIFETIME_BOUND { return &m_block->atoms()[0]; }

        void dumpState(PrintStream&);
        
    private:
        Handle(Heap&, AlignedMemoryAllocator*, void*);
        
        enum SweepDestructionMode { BlockHasNoDestructors, BlockHasDestructors };
        enum ScribbleMode { DontScribble, Scribble };
        enum EmptyMode { IsEmpty, NotEmpty };
        enum NewlyAllocatedMode { HasNewlyAllocated, DoesNotHaveNewlyAllocated };
        enum MarksMode { MarksStale, MarksNotStale };
        
        SweepDestructionMode sweepDestructionMode();
        EmptyMode emptyMode();
        ScribbleMode scribbleMode();
        NewlyAllocatedMode newlyAllocatedMode();
        MarksMode marksMode();
        
        static void poisonDecommittedPages(void*, size_t);
        void unpoisonDecommittedPages();

        template<bool, EmptyMode, SweepMode, SweepDestructionMode, ScribbleMode, NewlyAllocatedMode, MarksMode, typename DestroyFunc>
        void specializedSweep(FreeList*, EmptyMode, SweepMode, SweepDestructionMode, ScribbleMode, NewlyAllocatedMode, MarksMode, NOESCAPE const DestroyFunc&);

        void rebuildNewlyAllocatedByWord(const FreeList&);
        template<typename Func> void forEachFreeIntervalByWord(const WTF::BitSet<atomsPerBlock>& live, NOESCAPE const Func&);
        JS_EXPORT_PRIVATE void validateFreeIntervals(const WTF::BitSet<atomsPerBlock>& live, std::span<const std::pair<unsigned, unsigned>>);
        
        unsigned m_atomsPerCell { std::numeric_limits<unsigned>::max() };
        unsigned m_startAtom { std::numeric_limits<unsigned>::max() }; // Exact location of the first allocatable atom.
            
        CellAttributes m_attributes;
        bool m_isFreeListed { false };
        uint16_t m_decommittedPages { 0 }; // bit i set: OS page i of the block is decommitted
        uint16_t m_zeroPagesDuringSweep { 0 }; // The pages that were decommitted, and so all zero, when the sweep in progress began.
        HeapVersion m_markingVersionAtLastSweep; // A full collection is what moves MarkedSpace::markingVersion() on.
        unsigned m_index { std::numeric_limits<unsigned>::max() };

        AlignedMemoryAllocator* m_alignedMemoryAllocator { nullptr };
        BlockDirectory* m_directory { nullptr };
        MarkedBlock* const m_block { nullptr };

        // WeakSet is rarely accessed so keep it after the other members.
        WeakSet m_weakSet;
        void* m_verifierMemo { nullptr };
    };

private:    
    static constexpr size_t atomAlignmentMask = atomSize - 1;

    typedef char Atom[atomSize];

public:
    class Header {
    public:
        Header(VM&, Handle&);
        ~Header();

        static constexpr ptrdiff_t offsetOfVM() { return OBJECT_OFFSETOF(Header, m_vm); }

        Handle* handlePointerForNullCheck()
        {
            return WTF::opaque(&m_handle);
        }
        
    private:
        friend class LLIntOffsetsExtractor;
        friend class MarkedBlock;
        
        Handle& m_handle;
        // m_vm must remain a pointer (instead of a reference) because JSCLLIntOffsetsExtractor
        // will fail otherwise.
        VM* const m_vm;
        uint32_t m_cellSize { 0 };

        CountingLock m_lock;
    
        // The actual mark count can be computed by doing: m_biasedMarkCount - m_markCountBias. Note
        // that this count is racy. It will accurately detect whether or not exactly zero things were
        // marked, but if N things got marked, then this may report anything in the range [1, N] (or
        // before unbiased, it would be [1 + m_markCountBias, N + m_markCountBias].)
        MarkCountBiasType m_biasedMarkCount;
    
        // We bias the mark count so that if m_biasedMarkCount >= 0 then the block should be retired.
        // We go to all this trouble to make marking a bit faster: this way, marking knows when to
        // retire a block using a js/jns on m_biasedMarkCount.
        //
        // For example, if a block has room for 100 objects and retirement happens whenever 90% are
        // live, then m_markCountBias will be -90. This way, when marking begins, this will cause us to
        // set m_biasedMarkCount to -90 as well, since:
        //
        //     m_biasedMarkCount = actualMarkCount + m_markCountBias.
        //
        // Marking an object will increment m_biasedMarkCount. Once 90 objects get marked, we will have
        // m_biasedMarkCount = 0, which will trigger retirement. In other words, we want to set
        // m_markCountBias like so:
        //
        //     m_markCountBias = -(minMarkedBlockUtilization * cellsPerBlock)
        //
        // All of this also means that you can detect if any objects are marked by doing:
        //
        //     m_biasedMarkCount != m_markCountBias
        MarkCountBiasType m_markCountBias;

        // A block's live cells, those that survived the last collection or were allocated
        // after it (what isLive() means by "live"), are recorded in two bit sets. Each
        // bit set is current while its version matches the heap's, and stale otherwise.
        // Marking, sweeping and isLive() read them. A full block needs neither: its
        // directory's allocated bit says every cell is live, isLive() checks that bit
        // first, and a full block is not swept.
        //
        // "Survivors" means the cells marked as of the last collection's End.
        //
        // m_marks:
        // - Current: every cell marked since the most recent Full collection's Begin,
        //   when the marking version last advanced. Between collections, that is the
        //   survivors; during an Eden collection, the survivors plus what it has marked
        //   so far; during a Full collection, only what that collection has marked so far.
        // - Stale but still the survivors: only during a Full collection, whose Begin
        //   makes every block's marks stale while the survivors are still live. Marks one
        //   version behind keep recording survivors until resetStaleMarks() moves them
        //   into m_newlyAllocated (see staleMarksStillRecordSurvivors()). An Eden collection
        //   never needs this, since it does not advance the marking version.
        // - Otherwise: meaningless.
        //
        // m_newlyAllocated, usable while current and the block is not free-listed, holds
        // the live cells the marks might not: those allocated since the last collection,
        // and, once resetStaleMarks() has reset a Full collection's stale marks, the
        // survivors.
        // - While the block is free-listed, it is out of date, since allocation does not
        //   update it; the cells not on the free list are the live ones.
        // - stopAllocating() sets it to every cell not on the free list: the survivors
        //   plus the cells allocated since the last collection.
        // - resetStaleMarks(), in a Full collection, leaves it holding the same: either
        //   stopAllocating() already rebuilt it, or nothing has been allocated since and
        //   it becomes the survivors from the old marks.
        // - At every collection's End it stops being current, and until the block is
        //   allocated from again the marks alone say which cells are live.
        //
        // nullVersion means a bit set is not current: the block is new, or its bits were
        // reset when the heap's version counter wrapped.
        HeapVersion m_markingVersion;
        HeapVersion m_newlyAllocatedVersion;

        WTF::BitSet<atomsPerBlock> m_marks;
        WTF::BitSet<atomsPerBlock> m_newlyAllocated;
        Subspace* m_subspace;
    };
    
private:
    Header& header();
    const Header& header() const;

public:
    static constexpr size_t numberOfAtoms = blockSize / atomSize;
    static constexpr size_t numberOfPayloadAtoms = (blockSize - sizeof(Header)) / atomSize;
    static constexpr size_t payloadSize = numberOfPayloadAtoms * atomSize;
    static constexpr size_t headerSize = blockSize - payloadSize;
    static_assert(payloadSize == roundUpToMultipleOf<atomSize>(payloadSize));
    static_assert(headerSize == roundUpToMultipleOf<atomSize>(headerSize));
    static_assert(sizeof(Header) <= headerSize);

    static constexpr size_t firstPayloadRegionAtom = headerSize / atomSize;
    static constexpr size_t endAtom = blockSize / atomSize;
    static constexpr size_t offsetOfHeader = 0;
    static constexpr size_t headerAtom = offsetOfHeader / atomSize;

    static_assert(payloadSize == ((blockSize - sizeof(MarkedBlock::Header)) & ~(atomSize - 1)), "Payload size computed the alternate way should give the same result");
    static_assert(firstPayloadRegionAtom * atomSize == headerSize);
    static_assert(endAtom * atomSize == blockSize);
    static_assert(endAtom - firstPayloadRegionAtom == numberOfPayloadAtoms);

    enum class IsFirstInDirectory : bool { No, Yes };
    // Where there is no blockSpace, the allocator is asked for it.
    static MarkedBlock::Handle* tryCreate(Heap&, AlignedMemoryAllocator*, IsFirstInDirectory, void* blockSpace = nullptr);
        
    Handle& handle();
    const Handle& handle() const;
        
    VM& vm() const;
    inline JSC::Heap* heap() const;
    inline MarkedSpace* space() const;

    static bool isAtomAligned(const void*);
    static constexpr bool isAtomAligned(uintptr_t);
    static MarkedBlock* blockFor(const void*);
    unsigned atomNumber(const void*);
    size_t candidateAtomNumber(const void*);
        
    JS_EXPORT_PRIVATE size_t markCount();

    JS_EXPORT_PRIVATE bool isMarked(const void*);
    bool isMarked(HeapVersion markingVersion, const void*);
    bool isMarked(const void*, Dependency);
    bool testAndSetMarked(const void*, Dependency);
        
    bool isAtom(const void*);
    void clearMarked(const void*);
    
    bool isNewlyAllocated(const void*);
    void setNewlyAllocated(const void*);
    void clearNewlyAllocated(const void*);
    const WTF::BitSet<atomsPerBlock>& newlyAllocated() const;
    
    HeapVersion newlyAllocatedVersion() const { return header().m_newlyAllocatedVersion; }
    
    inline bool isNewlyAllocatedStale() const;
    
    inline bool hasAnyNewlyAllocated();
    void resetNewlyAllocatedForVersionWrap();
        
    size_t cellSize();
    size_t cellSizeInHeader();
    CellAttributes attributes() const;

    bool hasAnyMarked() const;
    inline void noteMarked();
#if ASSERT_ENABLED
    JS_EXPORT_PRIVATE void assertValidCell(VM&, HeapCell*) const;
#else
    void assertValidCell(VM&, HeapCell*) const { }
#endif
        
    WeakSet& weakSet();

    JS_EXPORT_PRIVATE bool areMarksStale();
    bool areMarksStale(HeapVersion markingVersion);
    
    Dependency aboutToMark(HeapVersion markingVersion, HeapCell*);
        
#if ASSERT_ENABLED
    JS_EXPORT_PRIVATE void assertMarksNotStale();
#else
    void assertMarksNotStale() { }
#endif
        
    void resetMarksForVersionWrap();
    
    bool isMarkedRaw(const void* p);
    HeapVersion markingVersion() const { return header().m_markingVersion; }
    
    const WTF::BitSet<atomsPerBlock>& marks() const;
    
    CountingLock& lock() { return header().m_lock; }
    
    Subspace* subspace() const { return header().m_subspace; }

    void populatePage() const
    {
        *std::bit_cast<volatile uint8_t*>(&header());
    }
    
    void setVerifierMemo(void*);
    template<typename T> T verifierMemo() const;

private:
    MarkedBlock(VM&, Handle&);
    ~MarkedBlock();
    Atom* atoms();
        
    JS_EXPORT_PRIVATE void resetStaleMarks(HeapVersion markingVersion, HeapCell*);
    NODELETE void clearHasAnyMarked();
    
    JS_EXPORT_PRIVATE void noteMarkedSlow();
    
    inline bool staleMarksStillRecordSurvivors(HeapVersion markingVersion);
    inline bool staleMarksStillRecordSurvivors(HeapVersion myMarkingVersion, HeapVersion markingVersion);

    // FIXME: rdar://139998916
    NO_RETURN_DUE_TO_CRASH NEVER_INLINE void analyzeInvalidHandleAndCrash(AbstractLocker&, HeapCell*);
    NO_RETURN_DUE_TO_CRASH NEVER_INLINE static void dumpInfoAndCrashForInvalidHandleV2(HeapCell*, uint64_t cellFirst8Bytes, uint64_t zeroCounts, uint64_t bitfield, uint64_t subspaceHash, VM* blockVM, VM* actualVM);
    NODELETE inline void setupTestForDumpInfoAndCrash();
};

inline MarkedBlock::Header& MarkedBlock::header()
{
    return *std::bit_cast<MarkedBlock::Header*>(atoms() + headerAtom);
}

inline const MarkedBlock::Header& MarkedBlock::header() const
{
    return const_cast<MarkedBlock*>(this)->header();
}

inline MarkedBlock::Handle& MarkedBlock::handle()
{
    return header().m_handle;
}

inline const MarkedBlock::Handle& MarkedBlock::handle() const
{
    return const_cast<MarkedBlock*>(this)->handle();
}

inline MarkedBlock& MarkedBlock::Handle::block()
{
    return *m_block;
}

inline MarkedBlock::Header& MarkedBlock::Handle::blockHeader()
{
    return block().header();
}

inline MarkedBlock::Atom* MarkedBlock::atoms()
{
    return reinterpret_cast<Atom*>(this);
}

inline bool MarkedBlock::isAtomAligned(const void* p)
{
    return isAtomAligned(std::bit_cast<uintptr_t>(p));
}

inline constexpr bool MarkedBlock::isAtomAligned(uintptr_t p)
{
    return !(p & atomAlignmentMask);
}

inline void* MarkedBlock::Handle::cellAlign(void* p)
{
    uintptr_t base = reinterpret_cast<uintptr_t>(block().atoms() + m_startAtom);
    uintptr_t bits = reinterpret_cast<uintptr_t>(p);
    bits -= base;
    bits -= bits % cellSize();
    bits += base;
    return reinterpret_cast<void*>(bits);
}

inline MarkedBlock* MarkedBlock::blockFor(const void* p)
{
    return reinterpret_cast<MarkedBlock*>(reinterpret_cast<uintptr_t>(p) & blockMask);
}

inline BlockDirectory* MarkedBlock::Handle::directory() const
{
    return m_directory;
}

inline AlignedMemoryAllocator* MarkedBlock::Handle::alignedMemoryAllocator() const
{
    return m_alignedMemoryAllocator;
}

inline JSC::Heap* MarkedBlock::Handle::heap() const
{
    return m_weakSet.heap();
}

inline VM& MarkedBlock::Handle::vm() const
{
    return m_weakSet.vm();
}

inline VM& MarkedBlock::vm() const
{
    return *header().m_vm;
}

inline WeakSet& MarkedBlock::Handle::weakSet()
{
    return m_weakSet;
}

inline WeakSet& MarkedBlock::weakSet()
{
    return handle().weakSet();
}

inline size_t MarkedBlock::Handle::cellSize()
{
    return m_atomsPerCell * atomSize;
}

inline size_t MarkedBlock::cellSize()
{
    return handle().cellSize();
}

inline size_t MarkedBlock::cellSizeInHeader()
{
    return header().m_cellSize;
}

inline CellAttributes MarkedBlock::Handle::attributes() const
{
    return m_attributes;
}

inline CellAttributes MarkedBlock::attributes() const
{
    return handle().attributes();
}

inline bool MarkedBlock::Handle::needsDestruction() const
{
    return m_attributes.destruction != DoesNotNeedDestruction;
}

inline DestructionMode MarkedBlock::Handle::destruction() const
{
    return m_attributes.destruction;
}

inline HeapCell::Kind MarkedBlock::Handle::cellKind() const
{
    return m_attributes.cellKind;
}

inline size_t MarkedBlock::candidateAtomNumber(const void* p)
{
    // This function must return size_t instead of unsigned since pointer |p| is not guaranteed that this is within MarkedBlock.
    // See MarkedBlock::isAtom which can accept out-of-bound pointers.
    return (reinterpret_cast<uintptr_t>(p) - reinterpret_cast<uintptr_t>(this)) / atomSize;
}

inline unsigned MarkedBlock::atomNumber(const void* p)
{
    size_t atomNumber = candidateAtomNumber(p);
    ASSERT(atomNumber >= handle().m_startAtom);
    ASSERT(atomNumber < endAtom);
    return atomNumber;
}

inline bool MarkedBlock::areMarksStale(HeapVersion markingVersion)
{
    return markingVersion != header().m_markingVersion;
}

inline Dependency MarkedBlock::aboutToMark(HeapVersion markingVersion, HeapCell* cell)
{
    HeapVersion version;
    Dependency dependency = Dependency::loadAndFence(&header().m_markingVersion, version);
    if (version != markingVersion) [[unlikely]]
        resetStaleMarks(markingVersion, cell);
    return dependency;
}

inline void MarkedBlock::Handle::assertMarksNotStale()
{
    block().assertMarksNotStale();
}

inline bool MarkedBlock::isMarkedRaw(const void* p)
{
    return header().m_marks.get(atomNumber(p));
}

inline bool MarkedBlock::isMarked(HeapVersion markingVersion, const void* p)
{
    HeapVersion version;
    Dependency dependency = Dependency::loadAndFence(&header().m_markingVersion, version);
    if (version != markingVersion) [[unlikely]]
        return false;
    return header().m_marks.concurrentGet(atomNumber(p), dependency);
}

inline bool MarkedBlock::isMarked(const void* p, Dependency dependency)
{
    assertMarksNotStale();
    return header().m_marks.concurrentGet(atomNumber(p), dependency);
}

inline bool MarkedBlock::testAndSetMarked(const void* p, Dependency dependency)
{
    assertMarksNotStale();
    return header().m_marks.concurrentTestAndSet(atomNumber(p), dependency);
}

inline const WTF::BitSet<MarkedBlock::atomsPerBlock>& MarkedBlock::marks() const
{
    return header().m_marks;
}

inline bool MarkedBlock::isNewlyAllocated(const void* p)
{
    return header().m_newlyAllocated.get(atomNumber(p));
}

inline void MarkedBlock::setNewlyAllocated(const void* p)
{
    header().m_newlyAllocated.set(atomNumber(p));
}

inline void MarkedBlock::clearNewlyAllocated(const void* p)
{
    header().m_newlyAllocated.clear(atomNumber(p));
}

inline const WTF::BitSet<MarkedBlock::atomsPerBlock>& MarkedBlock::newlyAllocated() const
{
    return header().m_newlyAllocated;
}

inline bool MarkedBlock::isAtom(const void* p)
{
    ASSERT(MarkedBlock::isAtomAligned(p));
    size_t atomNumber = candidateAtomNumber(p);

    auto& handle = this->handle();
    size_t startAtom = handle.m_startAtom;
    if (atomNumber < startAtom || atomNumber >= endAtom)
        return false;
    if ((atomNumber - startAtom) % handle.m_atomsPerCell) // Filters pointers into cell middles.
        return false;
    return true;
}

template <typename Functor>
inline IterationStatus MarkedBlock::Handle::forEachCell(NOESCAPE const Functor& functor)
{
    HeapCell::Kind kind = m_attributes.cellKind;
    for (size_t i = m_startAtom; i < endAtom; i += m_atomsPerCell) {
        HeapCell* cell = reinterpret_cast_ptr<HeapCell*>(&m_block->atoms()[i]);
        if (functor(i, cell, kind) == IterationStatus::Done)
            return IterationStatus::Done;
    }
    return IterationStatus::Continue;
}

inline bool MarkedBlock::hasAnyMarked() const
{
    return header().m_biasedMarkCount != header().m_markCountBias;
}

inline void MarkedBlock::setVerifierMemo(void* p)
{
    handle().m_verifierMemo = p;
}

template<typename T>
T MarkedBlock::verifierMemo() const
{
    return std::bit_cast<T>(header().m_handle.m_verifierMemo);
}

} // namespace JSC

namespace WTF {

struct MarkedBlockHash : PtrHash<JSC::MarkedBlock*> {
    static unsigned hash(JSC::MarkedBlock* const& key)
    {
        // Aligned VM regions tend to be monotonically increasing integers,
        // which is a great hash function, but we have to remove the low bits,
        // since they're always zero, which is a terrible hash function!
        return reinterpret_cast<uintptr_t>(key) / JSC::MarkedBlock::blockSize;
    }
};

template<> struct DefaultHash<JSC::MarkedBlock*> : MarkedBlockHash { };

void printInternal(PrintStream& out, JSC::MarkedBlock::Handle::SweepMode);

} // namespace WTF

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
