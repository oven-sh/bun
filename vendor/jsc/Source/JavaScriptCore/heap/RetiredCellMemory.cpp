#include "config.h"
#include "RetiredCellMemory.h"

#if BUSE(HARDENED_MALLOC)

#include "AlignedMemoryAllocator.h"
#include "MarkedSpace.h"
#include <bit>
#include <sys/mman.h>
#include <wtf/PageBlock.h>

namespace JSC {

// The memory reads as zero from here on.
static void releasePages(void* memory, size_t size)
{
    uintptr_t start = roundUpToMultipleOf(WTF::pageSize(), std::bit_cast<uintptr_t>(memory));
    uintptr_t end = (std::bit_cast<uintptr_t>(memory) + size) & ~(WTF::pageSize() - 1);
    if (start >= end)
        return;
    while (madvise(std::bit_cast<void*>(start), end - start, MADV_DONTNEED) == -1 && errno == EAGAIN) { }
}

// While the thread is busy this much stays resident, for kinds that take turns. The rest is surplus.
static constexpr size_t retiredBytesToKeep = 32 * MB;
static constexpr size_t retiredBytesPerBatch = 1 * MB;

void* RetiredMemory::tryTake(MarkedSpace& space)
{
    RetiredPages& pages = space.retiredPages();
    if (hasResidentPiece()) {
        pages.m_lists.remove(this);
        pages.m_numberOfBytes -= m_pieceSize;
    } else {
        pages.willTouch(m_pieceSize);
        if (m_pieces.isEmpty())
            return nullptr;
        --m_numberOfReleasedPieces;
    }
    void* piece = m_pieces.takeLast();
    m_numberOfUnusedPieces = std::min(m_numberOfUnusedPieces, m_pieces.size());
    if (hasResidentPiece())
        pages.m_lists.append(this);
    return piece;
}

void RetiredMemory::add(MarkedSpace& space, void* piece)
{
    bool wasListed = hasResidentPiece();
    if (!m_pieces.tryAppend(piece)) [[unlikely]] {
        // Memory that the list has no room for is lost until the process ends. It never holds cells of another kind.
        releasePages(piece, m_pieceSize);
        return;
    }
    RetiredPages& pages = space.retiredPages();
    if (wasListed)
        pages.m_lists.remove(this);
    pages.m_lists.append(this);
    pages.m_numberOfBytes += m_pieceSize;
}

// Blocks tend to retire in the order of their addresses, so one system call does for many of a batch.
void RetiredPages::releaseBatch(RetiredMemory& list, size_t end)
{
    size_t pieceSize = list.m_pieceSize;
    size_t begin = list.m_numberOfReleasedPieces;
    ASSERT(begin < end);
    auto batch = list.m_pieces.mutableSpan().subspan(begin, std::min(end - begin, std::max<size_t>(1, retiredBytesPerBatch / pieceSize)));
    std::ranges::sort(batch);
    for (size_t i = 0; i < batch.size();) {
        void* first = batch[i];
        size_t size = pieceSize;
        while (++i < batch.size() && std::bit_cast<uintptr_t>(batch[i]) == std::bit_cast<uintptr_t>(first) + size)
            size += pieceSize;
        releasePages(first, size);
    }
    list.m_numberOfReleasedPieces += batch.size();
    m_numberOfBytes -= batch.size() * pieceSize;
    if (!list.hasResidentPiece())
        m_lists.remove(&list);
}

void RetiredPages::releaseDownTo(size_t numberOfBytes)
{
    while (m_numberOfBytes > numberOfBytes) {
        RetiredMemory& list = *m_lists.head();
        releaseBatch(list, list.m_pieces.size());
    }
}

void RetiredPages::willTouch(size_t numberOfBytes)
{
    m_numberOfBytesToMakeUpFor += numberOfBytes;
    if (m_numberOfBytesToMakeUpFor < retiredBytesPerBatch)
        return;
    size_t toRelease = std::min(std::exchange(m_numberOfBytesToMakeUpFor, 0), m_numberOfBytes);
    releaseDownTo(std::max(retiredBytesToKeep, m_numberOfBytes - toRelease));
}

void RetiredPages::releaseSurplus()
{
    releaseDownTo(retiredBytesToKeep);
}

void RetiredPages::releaseUnused(ApproximateTime deadline)
{
    for (RetiredMemory* next = m_lists.head(); next;) {
        RetiredMemory& list = *std::exchange(next, next->next());
        while (list.m_numberOfReleasedPieces < list.m_numberOfUnusedPieces && ApproximateTime::now() < deadline)
            releaseBatch(list, list.m_numberOfUnusedPieces);
        list.m_numberOfUnusedPieces = list.m_pieces.size();
    }
}

size_t RetiredLargeCells::roundUp(size_t size)
{
    size_t step = std::max<size_t>(4 * KB, std::bit_floor(size) / 8);
    return roundUpToMultipleOf(step, size);
}

RetiredMemory* RetiredLargeCells::find(size_t size) const
{
    for (auto& list : m_bySize) {
        if (list->pieceSize() == size)
            return list.get();
    }
    return nullptr;
}

void* RetiredLargeCells::tryTake(MarkedSpace& space, size_t size)
{
    if (RetiredMemory* list = find(size))
        return list->tryTake(space);
    space.retiredPages().willTouch(size);
    return nullptr;
}

void RetiredLargeCells::add(MarkedSpace& space, void* memory, size_t size)
{
    ASSERT(size == roundUp(size));
    RetiredMemory* list = find(size);
    if (!list) {
        if (void* memoryOfList = WTF_TRY_MALLOC_FOR_CLASS(RetiredMemory, sizeof(RetiredMemory)))
            list = new (NotNull, memoryOfList) RetiredMemory(size);
        if (!list || !m_bySize.tryAppend(std::unique_ptr<RetiredMemory> { list })) [[unlikely]] {
            releasePages(memory, size);
            return;
        }
    }
    list->add(space, memory);
}

void RetiredLargeCells::freeAll(MarkedSpace& space, AlignedMemoryAllocator& allocator)
{
    for (auto& list : std::exchange(m_bySize, { })) {
        while (void* memory = list->tryTake(space))
            allocator.freeMemory(memory);
    }
}

} // namespace JSC

#endif // BUSE(HARDENED_MALLOC)
