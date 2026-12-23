#pragma once

#include <bmalloc/BPlatform.h>
#include <wtf/Platform.h>

#if BUSE(HARDENED_MALLOC)

#include <wtf/ApproximateTime.h>
#include <wtf/DoublyLinkedList.h>
#include <wtf/Noncopyable.h>
#include <wtf/StdLibExtras.h>
#include <wtf/Vector.h>

namespace JSC {

class AlignedMemoryAllocator;
class MarkedSpace;

// An address of the cage that has held cells of one kind holds no cells of another kind while the heap lives. So what a directory or a subspace has no use
// for goes into one of these lists and not back to the cage. Only the pages go back, to the system. All of this is for the thread with access to the heap.

// Pieces of memory of one size: MarkedBlocks, or cells that are larger than a block.
class RetiredMemory : public DoublyLinkedListNode<RetiredMemory> {
    WTF_MAKE_NONCOPYABLE(RetiredMemory);
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(RetiredMemory);
public:
    explicit RetiredMemory(size_t pieceSize)
        : m_pieceSize(pieceSize)
    {
    }

    size_t pieceSize() const { return m_pieceSize; }
    bool hasResidentPiece() const { return m_numberOfReleasedPieces < m_pieces.size(); }

    // Null is taken to mean that the caller allocates a new piece.
    void* tryTake(MarkedSpace&);
    void add(MarkedSpace&, void*);

private:
    friend class RetiredPages;
    friend class WTF::DoublyLinkedListNode<RetiredMemory>;

    RetiredMemory* m_prev { nullptr };
    RetiredMemory* m_next { nullptr };
    const size_t m_pieceSize;
    // A stack. Both numbers count from its bottom.
    Vector<void*> m_pieces;
    size_t m_numberOfReleasedPieces { 0 };
    size_t m_numberOfUnusedPieces { 0 }; // Since RetiredPages::releaseUnused().
};

// The pages that the lists of one heap keep resident, so that a kind that is needed again soon takes no page faults.
class RetiredPages {
    WTF_MAKE_NONCOPYABLE(RetiredPages);
public:
    RetiredPages() = default;

    bool isEmpty() const { return !m_numberOfBytes; }

    // Memory that is not resident is about to be used. As much of the surplus is released, so that the peaks of different kinds do not add up.
    void willTouch(size_t numberOfBytes);
    void releaseSurplus();
    void releaseAll() { releaseDownTo(0); }
    // Those that nobody has taken since the last call.
    void releaseUnused(ApproximateTime deadline);

private:
    friend class RetiredMemory;

    void releaseDownTo(size_t numberOfBytes);
    void releaseBatch(RetiredMemory&, size_t end);

    // Those that have a resident piece, the least recently used first.
    DoublyLinkedList<RetiredMemory> m_lists;
    size_t m_numberOfBytes { 0 };
    size_t m_numberOfBytesToMakeUpFor { 0 };
};

// The memory of cells that are larger than a block.
class RetiredLargeCells {
    WTF_MAKE_NONCOPYABLE(RetiredLargeCells);
public:
    RetiredLargeCells() = default;

    // Large cells have every length. Their memory comes in steps, so that it fits more than one of them.
    static size_t roundUp(size_t);

    void* tryTake(MarkedSpace&, size_t);
    // The size is what roundUp() has returned for this memory.
    void add(MarkedSpace&, void*, size_t);

    void freeAll(MarkedSpace&, AlignedMemoryAllocator&);

private:
    RetiredMemory* find(size_t) const;

    Vector<std::unique_ptr<RetiredMemory>> m_bySize;
};

} // namespace JSC

#endif // BUSE(HARDENED_MALLOC)
