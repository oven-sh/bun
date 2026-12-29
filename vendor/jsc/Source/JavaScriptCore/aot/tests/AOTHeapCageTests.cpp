/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTNativeTest.h"

#if ENABLE(AOT)

#include "AOTChildProcess.h"
#include "AOTRuntimeTable.h"
#include "AOTState.h"
#include "AOTVector.h"
#include "ArgList.h"
#include "BlockDirectoryInlines.h"
#include "CagedAlignedMemoryAllocator.h"
#include "Completion.h"
#include "DeferGCInlines.h"
#include "FastMallocAlignedMemoryAllocator.h"
#include "HeapInlines.h"
#include "HeapIterationScope.h"
#include "HeapUtil.h"
#include "JSArrayInlines.h"
#include "JSBigInt.h"
#include "JSCInlines.h"
#include "JSLock.h"
#include "MarkStack.h"
#include "MarkedBlock.h"
#include "MarkedBlockCage.h"
#include "MarkedSpaceInlines.h"
#include "ObjectConstructor.h"
#include "OwedOutOfMemoryError.h"
#include "PreciseAllocation.h"
#include "ReservedRangeHeap.h"
#include "SourceCode.h"
#include "StructureAlignedMemoryAllocator.h"
#include "TopExceptionScope.h"
#include "VM.h"
#include "VMTrapsInlines.h"
#include <array>
#include <cstdlib>
#include <cstring>
#include <optional>
#include <wtf/DataLog.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/Noncopyable.h>
#include <wtf/PageBlock.h>
#include <wtf/Threading.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/StringToIntegerConversion.h>

#if USE(MIMALLOC)
#include <bmalloc/bmalloc.h>
#include <bmalloc/mimalloc.h>
#endif

#if OS(LINUX)
#include <cxxabi.h>
#include <fcntl.h>
#include <link.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <ucontext.h>
#include <unistd.h>

extern "C" char __executable_start;
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

std::span<const NativeTest> heapCageTests();

namespace {

class TestVM {
    WTF_MAKE_NONCOPYABLE(TestVM);
public:
    TestVM()
        : m_vm(VM::create())
    {
        m_lock.emplace(*m_vm);
    }

    ~TestVM()
    {
        m_vm = nullptr;
        m_lock.reset();
    }

    VM& vm() { return *m_vm; }
    MarkedBlockCage& cage() { return m_vm->heap.cage(); }
    JSGlobalObject* createRealm() { return JSGlobalObject::create(*m_vm, JSGlobalObject::createStructure(*m_vm, jsNull())); }

private:
    RefPtr<VM> m_vm;
    std::optional<JSLockHolder> m_lock;
};

constexpr size_t rangeSize = 64 * MB;
constexpr size_t blockSize = MarkedBlock::blockSize;

} // anonymous namespace

static ReservedRangeHeap& createRange(size_t unusedPrefixSize = 0, size_t size = rangeSize)
{
    ReservedRangeHeap* range = ReservedRangeHeap::tryCreate({ .name = "Range of a test"_s, .size = size, .minSize = size, .unusedPrefixSize = unusedPrefixSize });
    AOT_TEST_CHECK(range && range->size() == size);
    return *range;
}

static bool isInside(const ReservedRangeHeap& range, const void* pointer, size_t size)
{
    return range.contains(pointer) && range.contains(static_cast<const uint8_t*>(pointer) + size - 1);
}

static void fill(void* pointer, size_t size, uint8_t seed)
{
    uint8_t* bytes = static_cast<uint8_t*>(pointer);
    for (size_t index = 0; index < size; ++index)
        bytes[index] = static_cast<uint8_t>(seed + index * 31);
}

static bool isFilled(const void* pointer, size_t size, uint8_t seed)
{
    const uint8_t* bytes = static_cast<const uint8_t*>(pointer);
    for (size_t index = 0; index < size; ++index) {
        if (bytes[index] != static_cast<uint8_t>(seed + index * 31))
            return false;
    }
    return true;
}

static void testRangeIsAlignedAndSized()
{
    ReservedRangeHeap* range = ReservedRangeHeap::tryCreate({ .name = "Aligned range"_s, .size = rangeSize, .minSize = rangeSize, .alignment = GB });
    AOT_TEST_CHECK(range && range->size() == rangeSize && range->start() && !(range->start() % GB));
    AOT_TEST_CHECK(range->contains(std::bit_cast<void*>(range->start())) && range->contains(std::bit_cast<void*>(range->start() + rangeSize - 1)));
    AOT_TEST_CHECK(!range->contains(std::bit_cast<void*>(range->start() - 1)) && !range->contains(std::bit_cast<void*>(range->start() + rangeSize)) && !range->contains(nullptr));

    AOT_TEST_CHECK(!(createRange().start() % rangeSize));
}

static void testPrefixIsNeverAllocated()
{
    constexpr size_t prefixSize = 64 * blockSize;
    constexpr size_t numberOfBlocks = std::min<size_t>(1000, 2 * rangeSize / blockSize / 8);
    ReservedRangeHeap& range = createRange(prefixSize, 2 * rangeSize);
    AOT_TEST_CHECK(range.contains(std::bit_cast<void*>(range.start())));
    for (size_t count = 0; count < numberOfBlocks; ++count) {
        void* block = range.tryAllocateAligned(blockSize, blockSize);
        AOT_TEST_CHECK(block && isInside(range, block, blockSize));
        AOT_TEST_CHECK(std::bit_cast<uintptr_t>(block) >= range.start() + prefixSize);
    }
    for (size_t size : { size_t { 16 }, 100 * KB, 4 * MB }) {
        void* memory = range.tryAllocate(size);
        AOT_TEST_CHECK(memory && std::bit_cast<uintptr_t>(memory) >= range.start() + prefixSize);
    }
}

static void testBlocksAreAligned()
{
    ReservedRangeHeap& range = createRange(blockSize);
    HashSet<void*> blocks;
    for (unsigned count = 0; count < 200; ++count) {
        void* block = range.tryAllocateAligned(blockSize, blockSize);
        AOT_TEST_CHECK(block && !(std::bit_cast<uintptr_t>(block) % blockSize) && blocks.add(block).isNewEntry);
        fill(block, blockSize, static_cast<uint8_t>(count));
    }
    unsigned count = 0;
    for (void* block : blocks)
        count += isFilled(block, blockSize, *static_cast<uint8_t*>(block));
    AOT_TEST_CHECK(count == blocks.size());
}

static void testAnySize()
{
    ReservedRangeHeap& range = createRange(blockSize, 256 * MB);
    Vector<std::pair<void*, size_t>> allocations;
    for (size_t size : { size_t { 16 }, 100 * KB, 40 * MB }) {
        void* memory = range.tryAllocate(size);
        AOT_TEST_CHECK(memory && isInside(range, memory, size) && range.sizeOf(memory) >= size && isInside(range, memory, range.sizeOf(memory)));
        fill(memory, size, static_cast<uint8_t>(allocations.size()));
        allocations.append({ memory, size });
    }
    for (size_t index = 0; index < allocations.size(); ++index)
        AOT_TEST_CHECK(isFilled(allocations[index].first, allocations[index].second, static_cast<uint8_t>(index)));
    for (auto [memory, size] : allocations)
        range.free(memory);
}

static void testReallocateKeepsBytes()
{
    ReservedRangeHeap& range = createRange(blockSize);
    void* memory = range.tryAllocate(100 * KB);
    AOT_TEST_CHECK(memory);
    fill(memory, 100 * KB, 5);
    void* neighbor = range.tryAllocate(100 * KB);
    AOT_TEST_CHECK(neighbor);
    fill(neighbor, 100 * KB, 9);

    void* grown = range.tryReallocate(memory, 3 * MB);
    AOT_TEST_CHECK(grown && isInside(range, grown, 3 * MB) && isFilled(grown, 100 * KB, 5));
    fill(grown, 3 * MB, 5);

    void* shrunk = range.tryReallocate(grown, 10 * KB);
    AOT_TEST_CHECK(shrunk && isInside(range, shrunk, 10 * KB) && isFilled(shrunk, 10 * KB, 5));
    AOT_TEST_CHECK(isFilled(neighbor, 100 * KB, 9));

    AOT_TEST_CHECK(!range.tryReallocate(shrunk, 2 * rangeSize) && isFilled(shrunk, 10 * KB, 5));
}

static void testFreeThenAllocateAgain()
{
    ReservedRangeHeap& range = createRange(blockSize);
    for (unsigned round = 0; round < 10000; ++round) {
        uint8_t* memory = static_cast<uint8_t*>(range.tryAllocate(MB));
        AOT_TEST_CHECK(memory && isInside(range, memory, MB));
        memory[0] = static_cast<uint8_t>(round);
        memory[MB - 1] = static_cast<uint8_t>(round);
        range.free(memory);
    }
}

static void testRangeTakesWhatBudgetLeaves()
{
    auto sizeWithBudget = [](size_t budget) {
        ReservedRangeHeap* range = ReservedRangeHeap::tryCreate({ .name = "Range under a budget"_s, .size = rangeSize, .minSize = 16 * MB, .addressSpaceBudget = budget });
        AOT_TEST_CHECK(range && !(range->start() % roundUpToPowerOfTwo(range->size())));
        void* block = range->tryAllocateAligned(blockSize, blockSize);
        AOT_TEST_CHECK(block && isInside(*range, block, blockSize));
        return range->size();
    };
    AOT_TEST_CHECK(sizeWithBudget(32 * MB) == 32 * MB);
    AOT_TEST_CHECK(sizeWithBudget(33 * MB) == 33 * MB);
    AOT_TEST_CHECK(sizeWithBudget(63 * MB) == 63 * MB);
    AOT_TEST_CHECK(sizeWithBudget(63 * MB + blockSize) == 63 * MB);
    AOT_TEST_CHECK(sizeWithBudget(rangeSize) == rangeSize);
    AOT_TEST_CHECK(sizeWithBudget(std::numeric_limits<size_t>::max()) == rangeSize);
    AOT_TEST_CHECK(sizeWithBudget(MB) == 16 * MB);
    AOT_TEST_CHECK(sizeWithBudget(0) == 16 * MB);
}

static void testExhaustionReturnsNull()
{
    ReservedRangeHeap& range = createRange(blockSize);
    AOT_TEST_CHECK(!range.tryAllocate(2 * rangeSize) && !range.tryAllocate(rangeSize));

    Vector<void*> allocations;
    while (void* memory = range.tryAllocate(MB)) {
        AOT_TEST_CHECK(isInside(range, memory, MB) && allocations.size() < rangeSize / MB);
        allocations.append(memory);
    }
    AOT_TEST_CHECK(allocations.size() >= 2);
    AOT_TEST_CHECK(!range.tryAllocate(MB) && !range.tryAllocateAligned(blockSize, MB));

    range.free(allocations.takeLast());
    range.free(allocations.takeLast());
    AOT_TEST_CHECK(range.tryAllocate(MB));
}

static void testRangeGrowsBySegments()
{
    constexpr size_t size = GB;
    constexpr size_t initialSegmentSize = 64 * MB;
    ReservedRangeHeap* range = ReservedRangeHeap::tryCreate({
        .name = "Growable range"_s,
        .size = size,
        .minSize = initialSegmentSize,
        .initialSegmentSize = initialSegmentSize,
        .alignment = GB,
        .unusedPrefixSize = blockSize,
        .placement = ReservedRangeHeap::Placement::RandomWindow,
        .initialAccess = ReservedRangeHeap::InitialAccess::None,
    });
    AOT_TEST_CHECK(range && !(range->start() % GB));
    if (range->size() == range->initialSegmentSize())
        return;
    AOT_TEST_CHECK(range->size() == size && range->initialSegmentSize() == initialSegmentSize && range->reservedSize() == initialSegmentSize);

    Vector<void*> blocks;
    while (blocks.size() * blockSize < 3 * initialSegmentSize) {
        void* block = range->tryAllocateAligned(blockSize, blockSize);
        AOT_TEST_CHECK(block && isInside(*range, block, blockSize) && !(std::bit_cast<uintptr_t>(block) % blockSize));
        fill(block, 64, static_cast<uint8_t>(blocks.size()));
        blocks.append(block);
    }
    size_t reservedSize = range->reservedSize();
    AOT_TEST_CHECK(reservedSize > 3 * initialSegmentSize && reservedSize <= size);

    void* large = range->tryAllocate(100 * MB);
    AOT_TEST_CHECK(large && isInside(*range, large, 100 * MB));
    fill(large, 64, 7);
    large = range->tryReallocate(large, 200 * MB);
    AOT_TEST_CHECK(large && isInside(*range, large, 200 * MB) && isFilled(large, 64, 7));
    range->free(large);

    for (size_t index = 0; index < blocks.size(); ++index)
        AOT_TEST_CHECK(isFilled(blocks[index], 64, static_cast<uint8_t>(index)));
    for (void* block : blocks)
        range->free(block);
    range->releaseFreeMemory();

    reservedSize = range->reservedSize();
    for (size_t index = 0; index < blocks.size(); ++index)
        blocks[index] = range->tryAllocateAligned(blockSize, blockSize);
    AOT_TEST_CHECK(!blocks.contains(nullptr) && range->reservedSize() == reservedSize);

    AOT_TEST_CHECK(!range->tryAllocate(size));
    size_t count = 0;
    while (range->tryAllocate(MB))
        ++count;
    AOT_TEST_CHECK(count < size / MB && range->reservedSize() <= size);
}

#if OS(LINUX) && USE(MIMALLOC)
static bool canRead(uintptr_t address)
{
    int ends[2];
    AOT_TEST_CHECK(!pipe(ends));
    bool result = write(ends[1], std::bit_cast<const void*>(address), 1) == 1;
    close(ends[0]);
    close(ends[1]);
    return result;
}

static void testRangeReservedWholeHasAccessInItsSegmentsOnly()
{
    if (!bmalloc::api::isEnabled())
        return;
    constexpr size_t size = GB;
    ReservedRangeHeap* range = ReservedRangeHeap::tryCreate({
        .name = "Range reserved whole"_s,
        .size = size,
        .minSize = size,
        .alignment = GB,
        .unusedPrefixSize = blockSize,
        .placement = ReservedRangeHeap::Placement::RandomWindow,
        .initialAccess = ReservedRangeHeap::InitialAccess::None,
    });
    AOT_TEST_CHECK(range && range->size() == size && range->reservedSize() == size && range->initialSegmentSize() == size);
    AOT_TEST_CHECK(!canRead(range->start()) && canRead(range->start() + blockSize) && !canRead(range->start() + size / 2) && !canRead(range->start() + size - blockSize));

    void* large = range->tryAllocate(200 * MB);
    AOT_TEST_CHECK(large && isInside(*range, large, 200 * MB));
    fill(large, 64, 7);
    AOT_TEST_CHECK(isFilled(large, 64, 7));
    range->free(large);

    Vector<void*> blocks;
    while (blocks.size() * blockSize < size / 8) {
        void* block = range->tryAllocateAligned(blockSize, blockSize);
        AOT_TEST_CHECK(block && isInside(*range, block, blockSize) && !(std::bit_cast<uintptr_t>(block) % blockSize));
        fill(block, 64, static_cast<uint8_t>(blocks.size()));
        blocks.append(block);
    }
    AOT_TEST_CHECK(!canRead(range->start()) && range->reservedSize() == size);
    for (size_t index = 0; index < blocks.size(); ++index)
        AOT_TEST_CHECK(isFilled(blocks[index], 64, static_cast<uint8_t>(index)));

    while (range->tryAllocateAligned(blockSize, blockSize)) { }
    AOT_TEST_CHECK(canRead(range->start() + size - blockSize));
}

static void testRangeThatCommitsOnDemandHasAccessToWhatIsUsed()
{
    if (!bmalloc::api::isEnabled())
        return;
    constexpr size_t size = GB;
    ReservedRangeHeap::setCommitsOnDemand(true);
    ReservedRangeHeap* range = ReservedRangeHeap::tryCreate({
        .name = "Range that commits on demand"_s,
        .size = size,
        .minSize = size,
        .alignment = GB,
        .unusedPrefixSize = blockSize,
        .placement = ReservedRangeHeap::Placement::RandomWindow,
        .initialAccess = ReservedRangeHeap::InitialAccess::None,
    });
    AOT_TEST_CHECK(range && range->size() == size && range->reservedSize() == size);
    AOT_TEST_CHECK(!canRead(range->start() + 32 * MB) && !canRead(range->start() + size - blockSize));

    void* block = range->tryAllocateAligned(blockSize, blockSize);
    AOT_TEST_CHECK(block && isInside(*range, block, blockSize));
    fill(block, blockSize, 7);
    AOT_TEST_CHECK(isFilled(block, blockSize, 7) && !canRead(range->start() + 32 * MB));

    void* large = range->tryAllocate(600 * MB);
    AOT_TEST_CHECK(large && isInside(*range, large, 600 * MB));
    range->free(large);
    range->free(block);
    ReservedRangeHeap::setCommitsOnDemand(false);
}

static void testReleasingFreeMemoryPurgesNoOtherRange()
{
    if (!bmalloc::api::isEnabled())
        return;
    auto isResident = [](void* page) {
        unsigned char state = 0;
        AOT_TEST_CHECK(!mincore(page, pageSize(), &state));
        return !!(state & 1);
    };
    long delay = mi_option_get(mi_option_purge_delay);
    mi_option_set(mi_option_purge_delay, 600 * 1000);

    ReservedRangeHeap& first = createRange(blockSize);
    ReservedRangeHeap& second = createRange(blockSize);
    void* memory = first.tryAllocate(4 * MB);
    AOT_TEST_CHECK(memory);
    fill(memory, 4 * MB, 3);
    void* page = std::bit_cast<void*>(roundDownToMultipleOf(pageSize(), std::bit_cast<uintptr_t>(memory) + 2 * MB));
    AOT_TEST_CHECK(isResident(page));
    first.free(memory);
    first.releaseFreeMemory();
    bool isResidentAfterOwnRangeRelease = isResident(page);
    second.releaseFreeMemory();
    bool isResidentAfterOtherRangeRelease = isResident(page);

    mi_option_set(mi_option_purge_delay, delay);
    AOT_TEST_CHECK(isResidentAfterOwnRangeRelease && isResidentAfterOtherRangeRelease);
}
#endif

#if OS(LINUX) && !ENABLE(AOT_GUARDED_PAGES)
static bool isMapped(void* page)
{
    unsigned char state = 0;
    return !mincore(page, pageSize(), &state);
}

static bool isZero(const uint8_t* bytes, size_t size)
{
    return std::all_of(bytes, bytes + size, [](uint8_t byte) {
        return !byte;
    });
}

static void testPiecesOfOneMappingGoTogether()
{
    constexpr size_t pieceSize = 64 * KB;
    uint8_t* first;
    uint8_t* second;
    {
        PagesOfVM pages(MB);
        first = static_cast<uint8_t*>(pages.allocate(pieceSize));
        second = static_cast<uint8_t*>(pages.allocate(pieceSize - 1));
        auto* third = static_cast<uint8_t*>(pages.allocate(1));
        AOT_TEST_CHECK(second == first + pieceSize && third == second + pieceSize);
        AOT_TEST_CHECK(isZero(first, pieceSize) && isZero(second, pieceSize));
        fill(second, pieceSize, 7);

        auto* large = static_cast<uint8_t*>(pages.allocate(2 * MB));
        AOT_TEST_CHECK(large && (large + 2 * MB <= first || large >= first + MB) && isZero(large, 2 * MB));
        pages.release(large, 2 * MB);
        AOT_TEST_CHECK(!isMapped(large));

        pages.willReleaseEverything();
        pages.release(first, pieceSize);
        pages.release(third, 1);
        AOT_TEST_CHECK(isMapped(first) && isMapped(third) && isFilled(second, pieceSize, 7));
    }
    AOT_TEST_CHECK(!isMapped(first) && !isMapped(second) && !isMapped(first + MB - pageSize()));
}

static void testEarlyReleasedPieceLeavesNeighbors()
{
    constexpr size_t pieceSize = 64 * KB;
    uint8_t* pieces[4];
    void* stranger;
    {
        PagesOfVM pages(MB);
        for (auto& piece : pieces) {
            piece = static_cast<uint8_t*>(pages.allocate(pieceSize));
            fill(piece, pieceSize, 5);
        }
        pages.release(pieces[1], pieceSize);
        AOT_TEST_CHECK(!isMapped(pieces[1]) && isFilled(pieces[0], pieceSize, 5) && isFilled(pieces[2], pieceSize, 5));
        stranger = mmap(pieces[1], pieceSize, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0);
        AOT_TEST_CHECK(stranger == pieces[1]);
        fill(stranger, pieceSize, 9);

        void* moved = mremap(pieces[3], pieceSize, 4 * MB, MREMAP_MAYMOVE);
        AOT_TEST_CHECK(moved != MAP_FAILED && moved != pieces[3]);
        pages.didMoveAway(pieces[3], pieceSize);
        AOT_TEST_CHECK(isFilled(moved, pieceSize, 5));
        pages.release(moved, 4 * MB);
        AOT_TEST_CHECK(!isMapped(moved));

        pages.willReleaseEverything();
        pages.release(pieces[0], pieceSize);
        AOT_TEST_CHECK(!isMapped(pieces[0]) && isFilled(pieces[2], pieceSize, 5));
    }
    AOT_TEST_CHECK(!isMapped(pieces[0]) && !isMapped(pieces[2]) && !isMapped(pieces[3]) && !isMapped(pieces[0] + MB - pageSize()));
    AOT_TEST_CHECK(isFilled(stranger, pieceSize, 9));
    munmap(stranger, pieceSize);
}
#endif

static void testRandomWindowsLieFarApart()
{
    constexpr size_t size = 64 * MB;
    constexpr size_t alignment = 32 * GB;
    uintptr_t lowest = std::numeric_limits<uintptr_t>::max();
    uintptr_t highest = 0;
    for (unsigned index = 0; index < 6; ++index) {
        ReservedRangeHeap* range = ReservedRangeHeap::tryCreate({ .name = "Range in a random window"_s, .size = size, .minSize = size, .alignment = alignment, .placement = ReservedRangeHeap::Placement::RandomWindow });
        AOT_TEST_CHECK(range && !(range->start() % alignment));
        lowest = std::min(lowest, range->start());
        highest = std::max(highest, range->start());
    }
    AOT_TEST_CHECK(highest - lowest > 4 * 1024 * GB);
}

static void testEncodeDecodeRoundTrip()
{
    static_assert(MarkedBlockCage::shift == 3 && MarkedBlockCage::maxSize == 32 * GB && MarkedBlockCage::minIndex == 1u << 21);
    constexpr uint64_t firstOffset = static_cast<uint64_t>(MarkedBlockCage::minIndex) << MarkedBlockCage::shift;
    constexpr uint64_t bases[] = { 0, MarkedBlockCage::maxSize, 0x7f00 * GB };
    constexpr uint64_t offsets[] = { firstOffset, firstOffset + 8, firstOffset + 16, 4 * GB - 8, 4 * GB, MarkedBlockCage::maxSize - 16, MarkedBlockCage::maxSize - 8 };
    for (uintptr_t base : bases) {
        AOT_TEST_CHECK(!(base % MarkedBlockCage::maxSize));
        for (uint64_t offset : offsets) {
            void* pointer = std::bit_cast<void*>(base + static_cast<uintptr_t>(offset));
            uint32_t index = MarkedBlockCage::encode(base, pointer);
            AOT_TEST_CHECK(index == offset >> MarkedBlockCage::shift && index >= MarkedBlockCage::minIndex);
            AOT_TEST_CHECK(MarkedBlockCage::decode(base, index) == pointer);
        }
    }
}

static void testBaseOfAnyCell()
{
    constexpr uintptr_t base = static_cast<uintptr_t>(0x7f00 * GB);
    constexpr uint64_t offsets[] = { 0, 8, 16 * MB, 4 * GB + 24, MarkedBlockCage::maxSize - 8 };
    for (uint64_t offset : offsets) {
        void* pointer = std::bit_cast<void*>(base + static_cast<uintptr_t>(offset));
        AOT_TEST_CHECK(MarkedBlockCage::baseOf(pointer) == base && cageBaseOf(static_cast<HeapCell*>(pointer)) == base);
    }
    AOT_TEST_CHECK(MarkedBlockCage::baseOf(std::bit_cast<void*>(base + static_cast<uintptr_t>(MarkedBlockCage::maxSize))) == base + MarkedBlockCage::maxSize);
    AOT_TEST_CHECK(MarkedBlockCage::baseOf(std::bit_cast<void*>(base - 8)) == base - MarkedBlockCage::maxSize);
}

static void testCageIsOffWithoutCompiledCode()
{
    if (Options::useAOT())
        return;
    AOT_TEST_CHECK(!MarkedBlockCage::isEnabled() && !MarkedBlockCage::isRequired());
    auto required = MarkedBlockCage::require();
    AOT_TEST_CHECK(!required && required.error() == MarkedBlockCage::Error::Disabled && !MarkedBlockCage::isRequired());

    MarkedBlockCage cage;
    AOT_TEST_CHECK(!cage.base() && !cage.size() && !cage.contains(&cage) && !cage.tryAllocate(16) && !cage.tryAllocateAligned(blockSize, blockSize) && !cage.usedIndices().count);
}

static constexpr unsigned cageSizeInMB = 256;

template<void (*body)()>
static void runInProcessWithCage()
{
    ASCIILiteral name;
    for (const NativeTest& test : heapCageTests()) {
        if (test.run == &runInProcessWithCage<body>)
            name = test.name;
    }
    AOT_TEST_CHECK(!name.isNull());

    if (MarkedBlockCage::isEnabled()) {
        AOT_TEST_CHECK(MarkedBlockCage::require().has_value() && MarkedBlockCage::isRequired());
        body();
        return;
    }

    ChildProcessLauncher launcher(String(programPath()), { });
    Vector<String> arguments { String(nativeSubcommandName), String(singleProcessFlag), String(name), "--useAOT=true"_s, makeString("--markedBlockCageSizeInMB="_s, cageSizeInMB), "--warmUpMarkedBlockStartAfterBlocks=64"_s };
    ChildProcessResult result = launcher.run(arguments.span());
    if (!result.exitedWith(0)) {
        dataLogLn(result.output);
        dataLogLn("The process with a cage ", result.description());
        failNativeTest(__FILE__, __LINE__, name.characters());
    }
}

#if OS(LINUX) && !ASAN_ENABLED && USE(MIMALLOC)
static constexpr ASCIILiteral markStackTest = "heap-cage/cage/mark-stack-that-cannot-grow-says-why"_s;
static constexpr ASCIILiteral lastWordsOnStructuresTest = "heap-cage/cage/last-words-on-structures-take-no-memory"_s;

enum class TakesFromTypedHeaps : bool { No, Yes };

// From the heaps that WebKit sorts what it allocates into (bmalloc/MimallocDomains.h), but not from what malloc itself uses. With No
// only from ordinary heaps, where what is given back has room for blocks of any size. A typed heap never gives a page to another size.
// One heap after the other, because each request that fails takes long. The blocks become a list that begins at `taken`.
static void takeAllOfSize(size_t size, TakesFromTypedHeaps takesFromTypedHeaps, void*& taken)
{
    auto takeAll = [&](const Invocable<void*()> auto& tryTake) {
        while (void* block = tryTake()) {
            *static_cast<void**>(block) = taken;
            taken = block;
        }
    };

    takeAll([&] {
        void* block;
        return tryFastMalloc(size).getValue(block) ? block : nullptr;
    });
#if BUSE(HARDENED_MALLOC)
    for (MallocDomain domain : { MallocDomain::Storage, MallocDomain::Buffers, MallocDomain::PrimitiveBytes })
        takeAll([&] { return tryDomainMalloc(domain, size); });
    if (takesFromTypedHeaps == TakesFromTypedHeaps::No)
        return;
    for (unsigned which = 0; which < bmalloc::MimallocDomains::numberOfHeaps; ++which)
        takeAll([&] { return bmalloc::MimallocDomains::tryMalloc(static_cast<bmalloc::MimallocHeap>(which), size); });
#else
    UNUSED_PARAM(takesFromTypedHeaps);
#endif
}

static void saysLastWordsUnderLimitOnAddressSpace(ASCIILiteral test, ASCIILiteral lastWords, const Invocable<void()> auto& body)
{
    if (MarkedBlockCage::isEnabled()) {
        AOT_TEST_CHECK(MarkedBlockCage::require().has_value() && MarkedBlockCage::isRequired());
        body();
        return;
    }

    ChildProcessLauncher launcher("/bin/sh"_s, { });
    Vector<String> arguments { "-c"_s, "ulimit -c 0 && ulimit -v 2097152 && exec \"$0\" \"$@\""_s, String(programPath()), String(nativeSubcommandName), String(singleProcessFlag), String(test), "--useAOT=true"_s };
    ChildProcessResult result = launcher.run(arguments.span());
    if (!result.exitedWith(EXIT_FAILURE) || !result.output.contains(lastWords)) {
        dataLogLn(result.output);
        dataLogLn("The process under a limit on address space ", result.description());
        failNativeTest(__FILE__, __LINE__, test.characters());
    }
}

static void saysLastWordsWithNothingLeft(ASCIILiteral test, ASCIILiteral lastWords, const Invocable<void()> auto& findNoMemory)
{
    saysLastWordsUnderLimitOnAddressSpace(test, lastWords, [&] {
        void* taken = nullptr;
        for (size_t size : { 64 * MB, MB, 64 * KB, 4 * KB })
            takeAllOfSize(size, TakesFromTypedHeaps::Yes, taken);
        for (size_t size = KB; size; size -= 16)
            takeAllOfSize(size, TakesFromTypedHeaps::Yes, taken);
        findNoMemory();
    });
}

static void testMarkStackThatCannotGrowSaysWhy()
{
    saysLastWordsWithNothingLeft(markStackTest, "FATAL: out of memory. The limit on address space (ulimit -v) leaves no room for more JavaScript objects. Raise the limit."_s, [] {
        MarkStackArray stack;
    });
}

static void testLastWordsOnStructuresTakeNoMemory()
{
    saysLastWordsWithNothingLeft(lastWordsOnStructuresTest, "FATAL: out of memory. The limit on address space (ulimit -v) leaves this executable "_s, [] {
        MarkedBlockCage::logExhaustion(MarkedBlockCage::ExhaustedHeap::Structures);
        _exit(EXIT_FAILURE);
    });
}
#endif

#if OS(LINUX) && !ASAN_ENABLED && USE(MIMALLOC)
static constexpr ASCIILiteral frameLinePrefix = "frame 0x"_s;

static void printFramesAndEnd(int signalNumber, siginfo_t* info, void* context)
{
    auto print = [](ASCIILiteral prefix, uintptr_t value) {
        char line[64];
        int length = snprintf(line, sizeof(line), "%s%lx\n", prefix.characters(), static_cast<unsigned long>(value));
        if (write(STDERR_FILENO, line, length) < 0) { }
    };
    auto& machine = static_cast<ucontext_t*>(context)->uc_mcontext;
#if CPU(X86_64)
    uintptr_t pc = machine.gregs[REG_RIP];
    uintptr_t frame = machine.gregs[REG_RBP];
#else
    uintptr_t pc = machine.pc;
    uintptr_t frame = machine.regs[29];
#endif
    print("signal at address 0x"_s, std::bit_cast<uintptr_t>(info->si_addr));
    for (unsigned depth = 0; depth < 32; ++depth) {
        print(frameLinePrefix, pc);
        if (!frame || frame % sizeof(uintptr_t))
            break;
        auto* words = std::bit_cast<uintptr_t*>(frame);
        if (words[0] <= frame)
            break;
        pc = words[1];
        frame = words[0];
    }
    signal(signalNumber, SIG_DFL);
    raise(signalNumber);
}

static void printFramesAtSignals()
{
    struct sigaction action { };
    action.sa_sigaction = printFramesAndEnd;
    action.sa_flags = SA_SIGINFO | SA_RESETHAND | SA_NODEFER;
    for (int signalNumber : { SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGABRT })
        AOT_TEST_CHECK(!sigaction(signalNumber, &action, nullptr));
}

static String withNamedFrames(const String& output)
{
    int file = open("/proc/self/exe", O_RDONLY);
    struct stat status;
    if (file < 0 || fstat(file, &status))
        return output;
    auto* bytes = static_cast<const uint8_t*>(mmap(nullptr, status.st_size, PROT_READ, MAP_PRIVATE, file, 0));
    close(file);
    if (bytes == MAP_FAILED)
        return output;
    auto* header = reinterpret_cast<const ElfW(Ehdr)*>(bytes);
    auto sections = unsafeMakeSpan(reinterpret_cast<const ElfW(Shdr)*>(bytes + header->e_shoff), header->e_shnum);
    std::span<const ElfW(Sym)> symbols;
    const char* names = nullptr;
    for (auto& section : sections) {
        if (section.sh_type != SHT_SYMTAB)
            continue;
        symbols = unsafeMakeSpan(reinterpret_cast<const ElfW(Sym)*>(bytes + section.sh_offset), section.sh_size / sizeof(ElfW(Sym)));
        names = reinterpret_cast<const char*>(bytes + sections[section.sh_link].sh_offset);
    }
    uintptr_t slide = header->e_type == ET_DYN ? std::bit_cast<uintptr_t>(&__executable_start) : 0;

    StringBuilder result;
    for (auto line : StringView(output).split('\n')) {
        result.append(line);
        if (line.startsWith(frameLinePrefix)) {
            uintptr_t address = parseInteger<uint64_t>(line.substring(frameLinePrefix.length()), 16).value_or(0) - slide;
            for (auto& symbol : symbols) {
                if (ELF64_ST_TYPE(symbol.st_info) != STT_FUNC || address - symbol.st_value >= symbol.st_size)
                    continue;
                int status = -1;
                char* demangled = abi::__cxa_demangle(names + symbol.st_name, nullptr, nullptr, &status);
                result.append(' ', String::fromUTF8(status ? names + symbol.st_name : demangled));
                free(demangled);
                break;
            }
        }
        result.append('\n');
    }
    munmap(const_cast<uint8_t*>(bytes), status.st_size);
    return result.toString();
}

template<void (*body)()>
static void runInProcessWithSharedRange()
{
    ASCIILiteral name;
    for (const NativeTest& test : heapCageTests()) {
        if (test.run == &runInProcessWithSharedRange<body>)
            name = test.name;
    }
    AOT_TEST_CHECK(!name.isNull());

    if (MarkedBlockCage::isEnabled()) {
        AOT_TEST_CHECK(MarkedBlockCage::require().has_value() && MarkedBlockCage::isRequired());
        printFramesAtSignals();
        body();
        return;
    }

    ChildProcessLauncher launcher("/bin/sh"_s, { });
    Vector<String> arguments { "-c"_s, "ulimit -c 0 && ulimit -v 1048576 && exec \"$0\" \"$@\""_s, String(programPath()), String(nativeSubcommandName), String(singleProcessFlag), String(name), "--useAOT=true"_s };
    ChildProcessResult result = launcher.run(arguments.span());
    if (!result.exitedWith(0)) {
        dataLogLn(withNamedFrames(result.output));
        dataLogLn("The process under a limit on address space ", result.description());
        failNativeTest(__FILE__, __LINE__, name.characters());
    }
}

static constexpr size_t sizeOfCellLargerThanBlock = 2 * blockSize;

static void takeAllRoom(MarkedBlockCage& cage)
{
    for (size_t size = MB; size >= blockSize; size /= 2) {
        while (cage.tryAllocate(size)) { }
    }
    while (cage.tryAllocate(sizeOfCellLargerThanBlock)) { }
    while (cage.tryAllocateAligned(blockSize, blockSize)) { }
}

static Vector<void*, 128> takeBlocksOfSharedReserve(MarkedBlockCage& cage)
{
    Vector<void*, 128> blocks;
    AOT_TEST_CHECK(!cage.tryAllocateAligned(blockSize, blockSize) && !cage.tryAllocateAlignedFromSharedReserve(blockSize, blockSize));
    AOT_TEST_CHECK(cage.releaseLastReserve() && !cage.releaseLastReserve());
    while (void* block = cage.tryAllocateAlignedFromSharedReserve(blockSize, blockSize)) {
        AOT_TEST_CHECK(cage.contains(block) && !(std::bit_cast<uintptr_t>(block) % blockSize));
        blocks.append(block);
    }
    return blocks;
}

static void checkSharedReserveIsWholeAgainBehindCageThatThrew()
{
    MarkedBlockCage first;
    MarkedBlockCage waiting;
    AOT_TEST_CHECK(first.base() && waiting.base() == first.base());
    takeAllRoom(first);

    size_t whole;
    {
        MarkedBlockCage cage;
        auto blocks = takeBlocksOfSharedReserve(cage);
        whole = blocks.size();
        AOT_TEST_CHECK(whole == MB / blockSize);
        cage.didThrowOutOfMemoryError();
        for (void* block : blocks)
            cage.free(block);
    }
    AOT_TEST_CHECK(takeBlocksOfSharedReserve(waiting).size() == whole);
}

static void checkSharedReserveIsWholeAgainBehindCageThatStays()
{
    MarkedBlockCage first;
    MarkedBlockCage waiting;
    MarkedBlockCage cage;
    std::array<void*, 8> spare;
    for (void*& block : spare)
        block = first.tryAllocateAligned(blockSize, blockSize);
    takeAllRoom(first);

    auto blocks = takeBlocksOfSharedReserve(cage);
    size_t whole = blocks.size();
    cage.didThrowOutOfMemoryError();
    for (void* block : blocks)
        cage.free(block);
    for (void* block : spare)
        first.free(block);
    for (size_t count = 0; count < whole; ++count)
        cage.keepReserveOnceHalfFull();
    takeAllRoom(first);
    AOT_TEST_CHECK(takeBlocksOfSharedReserve(waiting).size() == whole);
}

static void checkSharedReserveHoldsLargeCellsOfSeveralCages()
{
    MarkedBlockCage first;
    std::array<MarkedBlockCage, 4> cages;
    std::array<void*, 4> cells;
    for (MarkedBlockCage& cage : cages) {
        cage.keepReserveOnceHalfFull();
        AOT_TEST_CHECK(cage.reserveSize() == blockSize);
    }
    takeAllRoom(first);

    for (MarkedBlockCage& cage : cages) {
        AOT_TEST_CHECK(!cage.tryAllocate(sizeOfCellLargerThanBlock) && cage.releaseLastReserve());
        takeAllRoom(first);
    }

    for (unsigned round = 0; round < 3; ++round) {
        for (unsigned index = 0; index < cages.size(); ++index) {
            MarkedBlockCage& cage = cages[index];
            cells[index] = cage.tryAllocate(sizeOfCellLargerThanBlock);
            AOT_TEST_CHECK(cells[index] && cage.contains(cells[index]));
            fill(cells[index], sizeOfCellLargerThanBlock, index);
        }
        cells[0] = cages[0].tryReallocate(cells[0], 2 * sizeOfCellLargerThanBlock);
        AOT_TEST_CHECK(cells[0]);
        for (unsigned index = 0; index < cages.size(); ++index) {
            AOT_TEST_CHECK(isFilled(cells[index], sizeOfCellLargerThanBlock, index));
            cages[index].free(cells[index]);
        }
    }
    void* largest = cages[0].tryAllocate(MB);
    AOT_TEST_CHECK(largest && !cages[1].tryAllocate(sizeOfCellLargerThanBlock));
    cages[0].free(largest);
}

static void checkCellInFullRangeGrowsIntoSharedReserve()
{
    MarkedBlockCage first;
    MarkedBlockCage cage;
    void* cell = cage.tryAllocate(sizeOfCellLargerThanBlock);
    AOT_TEST_CHECK(cell);
    fill(cell, sizeOfCellLargerThanBlock, 1);
    takeAllRoom(first);

    AOT_TEST_CHECK(!cage.tryReallocate(cell, 2 * sizeOfCellLargerThanBlock) && isFilled(cell, sizeOfCellLargerThanBlock, 1));
    AOT_TEST_CHECK(cage.releaseLastReserve());
    void* grown = cage.tryReallocate(cell, 2 * sizeOfCellLargerThanBlock);
    AOT_TEST_CHECK(grown && grown != cell && cage.contains(grown) && isFilled(grown, sizeOfCellLargerThanBlock, 1));
    cage.free(grown);
    void* largest = cage.tryAllocate(MB);
    AOT_TEST_CHECK(largest);
    cage.free(largest);
}

struct MallocFailingOnRequest : FastMalloc {
    static void* tryMalloc(size_t size) { return s_refuses ? nullptr : FastMalloc::tryMalloc(size); }
    static void* tryZeroedMalloc(size_t size) { return s_refuses ? nullptr : FastMalloc::tryZeroedMalloc(size); }
    static inline bool s_refuses { false };
};

static void checkTableIsUnchangedWhenGrowthFails()
{
    using Map = HashMap<unsigned, unsigned, DefaultHash<unsigned>, HashTraits<unsigned>, HashTraits<unsigned>, WTF::HashTableTraits, MallocFailingOnRequest>;
    Map map;
    auto holdsKeysUpTo = [&](unsigned last) {
        if (map.size() != last)
            return false;
        for (unsigned key = 1; key <= last; ++key) {
            if (map.get(key) != key + 1)
                return false;
        }
        return !map.contains(last + 1);
    };

    unsigned key = 0;
    while (key < 5000) {
        AOT_TEST_CHECK(map.tryReserveCapacityForAdd());
        unsigned capacity = map.capacity();
        ++key;
        map.add(key, key + 1);
        AOT_TEST_CHECK(map.capacity() == capacity);
    }
    AOT_TEST_CHECK(holdsKeysUpTo(key));

    MallocFailingOnRequest::s_refuses = true;
    unsigned capacity = map.capacity();
    while (map.tryReserveCapacityForAdd()) {
        ++key;
        map.add(key, key + 1);
        AOT_TEST_CHECK(map.capacity() == capacity);
    }
    AOT_TEST_CHECK(key > 5000 && key < capacity);
    AOT_TEST_CHECK(map.capacity() == capacity);
    AOT_TEST_CHECK(holdsKeysUpTo(key));

    for (unsigned removed = key; removed > key - 100; --removed)
        map.remove(removed);
    key -= 100;
    AOT_TEST_CHECK(!map.tryReserveCapacityForAdd());
    AOT_TEST_CHECK(holdsKeysUpTo(key));

    MallocFailingOnRequest::s_refuses = false;
    AOT_TEST_CHECK(map.tryReserveCapacityForAdd());
    AOT_TEST_CHECK(map.capacity() == 2 * capacity);
    AOT_TEST_CHECK(holdsKeysUpTo(key));

    Map empty;
    MallocFailingOnRequest::s_refuses = true;
    AOT_TEST_CHECK(!empty.tryReserveCapacityForAdd());
    AOT_TEST_CHECK(!empty.capacity());
    MallocFailingOnRequest::s_refuses = false;
    AOT_TEST_CHECK(empty.tryReserveCapacityForAdd());
    AOT_TEST_CHECK(empty.capacity());

    AOT_TEST_CHECK(empty.tryReserveCapacityForAdd(3000));
    capacity = empty.capacity();
    for (key = 1; key <= 3000; ++key)
        empty.add(key, key);
    AOT_TEST_CHECK(empty.capacity() == capacity);
}

class LargePiecesOfMalloc {
    WTF_MAKE_NONCOPYABLE(LargePiecesOfMalloc);
public:
    LargePiecesOfMalloc()
    {
#if BUSE(HARDENED_MALLOC)
        // Small pieces are still to be had. No heap takes them from a page of another, so each gets a page of each size first.
        for (size_t size = 16; size <= 8 * KB; size += std::max<size_t>(16, size / 8)) {
            auto keep = [&](void* block) {
                AOT_TEST_CHECK(block);
                *static_cast<void**>(block) = std::exchange(m_taken, block);
            };
            keep(tryDomainMalloc(MallocDomain::Storage, size));
            for (unsigned which = 0; which < bmalloc::MimallocDomains::numberOfHeaps; ++which)
                keep(bmalloc::MimallocDomains::tryMalloc(static_cast<bmalloc::MimallocHeap>(which), size));
        }
#endif
        // The lists and tables that must not grow are Storage, and what is made beside them needs its typed heaps.
        takeAllOfSize(64 * MB, TakesFromTypedHeaps::No, m_taken);
        for (size_t size = MB; size >= 64 * KB; size -= 8 * KB)
            takeAllOfSize(size, TakesFromTypedHeaps::No, m_taken);
    }

    ~LargePiecesOfMalloc() { giveBack(); }

    void giveBack()
    {
        while (m_taken)
            fastFree(std::exchange(m_taken, *static_cast<void**>(m_taken)));
    }

private:
    void* m_taken { nullptr };
};

static BlockDirectory& directoryOf(const JSCell* cell)
{
    AOT_TEST_CHECK(cell && !cell->isPreciseAllocation());
    return *cell->markedBlock().handle().directory();
}

static unsigned numberOfBlocks(BlockDirectory& directory)
{
    unsigned count = 0;
    directory.forEachBlock([&](MarkedBlock::Handle*) {
        ++count;
    });
    return count;
}

class BlocksOfNoHeap {
    WTF_MAKE_NONCOPYABLE(BlocksOfNoHeap);
public:
    BlocksOfNoHeap(VM& vm, JSGlobalObject* realm)
        : m_vm(vm)
        , m_blocks(vm.heap.objectSpace().blocks())
        , m_directory(directoryOf(constructEmptyObject(realm)))
    {
    }

    ~BlocksOfNoHeap()
    {
        while (m_count)
            m_blocks.remove(block(--m_count));
    }

    bool tryAdd()
    {
        if (!m_vm.heap.cage().willAddBlock(m_vm, m_directory))
            return false;
        unsigned capacity = m_blocks.set().capacity();
        m_blocks.add(block(m_count++));
        AOT_TEST_CHECK(m_blocks.set().capacity() == capacity);
        return true;
    }

    void addUntilCapacityIs(unsigned capacity)
    {
        while (m_blocks.set().capacity() < capacity)
            AOT_TEST_CHECK(tryAdd());
        AOT_TEST_CHECK(m_blocks.set().capacity() == capacity);
    }

    void addUntilSetHasNoRoom()
    {
        unsigned capacity = m_blocks.set().capacity();
        while (tryAdd()) { }
        AOT_TEST_CHECK(m_blocks.set().capacity() == capacity);
    }

private:
    static MarkedBlock* block(unsigned index) { return std::bit_cast<MarkedBlock*>(static_cast<uintptr_t>(index + 1) * blockSize); }

    VM& m_vm;
    MarkedBlockSet& m_blocks;
    BlockDirectory& m_directory;
    unsigned m_count { 0 };
};

static constexpr ASCIILiteral noRoomForObjectsUnderLimit = "FATAL: out of memory. The limit on address space (ulimit -v) leaves no room for more JavaScript objects. Raise the limit."_s;

static constexpr unsigned capacityOfSetWithLargeTable = 16384;

static void checkSetOfBlocksWithoutMemoryToGrowTakesWhatItHasRoomFor()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    const auto& set = vm.heap.objectSpace().blocks().set();
    DeferGC deferGC(vm);
    BlocksOfNoHeap blocks(vm, realm);

    blocks.addUntilCapacityIs(capacityOfSetWithLargeTable);

    LargePiecesOfMalloc pieces;
    blocks.addUntilSetHasNoRoom();
    AOT_TEST_CHECK(set.size() > capacityOfSetWithLargeTable / 2 - capacityOfSetWithLargeTable / 16);
    AOT_TEST_CHECK(!blocks.tryAdd() && set.capacity() == capacityOfSetWithLargeTable);
    AOT_TEST_CHECK(!vm.traps().needsOutOfMemoryError());

    pieces.giveBack();
    AOT_TEST_CHECK(blocks.tryAdd() && set.capacity() == 2 * capacityOfSetWithLargeTable);
}

static constexpr ASCIILiteral setOfBlocksWithoutRoomTest = "heap-cage/cage/set-of-blocks-without-room-for-a-block-says-why"_s;

static void testSetOfBlocksWithoutRoomForBlockSaysWhy()
{
    saysLastWordsUnderLimitOnAddressSpace(setOfBlocksWithoutRoomTest, noRoomForObjectsUnderLimit, [] {
        TestVM test;
        JSGlobalObject* realm = test.createRealm();
        VM& vm = test.vm();
        DeferGC deferGC(vm);
        BlocksOfNoHeap blocks(vm, realm);
        blocks.addUntilCapacityIs(capacityOfSetWithLargeTable);
        LargePiecesOfMalloc pieces;
        blocks.addUntilSetHasNoRoom();
        for (unsigned count = 0; count < 100000; ++count)
            constructEmptyObject(realm);
    });
}

static constexpr ASCIILiteral structureBlockWithoutRoomTest = "heap-cage/cage/structure-block-that-the-set-has-no-room-for-names-the-limit-on-address-space"_s;

static void testStructureBlockThatSetHasNoRoomForNamesLimitOnAddressSpace()
{
    saysLastWordsUnderLimitOnAddressSpace(structureBlockWithoutRoomTest, noRoomForObjectsUnderLimit, [] {
        TestVM test;
        JSGlobalObject* realm = test.createRealm();
        VM& vm = test.vm();
        DeferGC deferGC(vm);
        BlocksOfNoHeap blocks(vm, realm);
        blocks.addUntilCapacityIs(capacityOfSetWithLargeTable);
        LargePiecesOfMalloc pieces;
        blocks.addUntilSetHasNoRoom();
        for (unsigned count = 0; count < 100000; ++count)
            JSFinalObject::createStructure(vm, realm, jsNull(), 0);
    });
}

static void checkStorageGetsNoBlockThatSetHasNoRoomFor()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    DeferGC deferGC(vm);
    BlocksOfNoHeap blocks(vm, realm);
    blocks.addUntilCapacityIs(capacityOfSetWithLargeTable);
    LargePiecesOfMalloc pieces;
    blocks.addUntilSetHasNoRoom();

    constexpr size_t size = 64;
    constexpr unsigned most = 100000;
    auto tryAllocate = [&] {
        return vm.auxiliarySpace().allocate(vm, size, nullptr, AllocationFailureMode::ReturnNull);
    };
    unsigned made = 0;
    while (made < most && tryAllocate())
        ++made;
    AOT_TEST_CHECK(made < most);
    AOT_TEST_CHECK(!tryAllocate());

    pieces.giveBack();
    AOT_TEST_CHECK(tryAllocate());
}

static constexpr unsigned capacityOfListBeforeLargeList = 2053;
static constexpr unsigned capacityOfLargeListOfBlocks = 3079;

static constexpr ASCIILiteral listOfBlocksWithoutRoomTest = "heap-cage/cage/list-of-blocks-without-room-for-a-block-says-why"_s;

static void testListOfBlocksWithoutRoomForBlockSaysWhy()
{
    saysLastWordsUnderLimitOnAddressSpace(listOfBlocksWithoutRoomTest, noRoomForObjectsUnderLimit, [] {
        TestVM test;
        JSGlobalObject* realm = test.createRealm();
        VM& vm = test.vm();
        DeferGC deferGC(vm);
        BlocksOfNoHeap blocks(vm, realm);
        blocks.addUntilCapacityIs(capacityOfSetWithLargeTable);

        BlockDirectory& directory = directoryOf(constructEmptyObject(realm));
        auto addObjects = [&] {
            for (unsigned count = 0; count < 100; ++count)
                constructEmptyObject(realm);
        };
        while (numberOfBlocks(directory) <= capacityOfListBeforeLargeList)
            addObjects();
        AOT_TEST_CHECK(numberOfBlocks(directory) < capacityOfLargeListOfBlocks);

        LargePiecesOfMalloc pieces;
        for (unsigned count = 0; count < 16 * capacityOfLargeListOfBlocks; ++count)
            addObjects();
    });
}

static void checkDirectoryTakesNoBlockThatItsListHasNoRoomFor()
{
    TestVM test;
    test.createRealm();
    VM& vm = test.vm();
    constexpr unsigned lengthOfKept = 200;
    constexpr unsigned lengthOfDropped = 300;
    auto create = [&](unsigned length) {
        JSBigInt* cell = JSBigInt::tryCreateWithLength(vm, length);
        AOT_TEST_CHECK(cell);
        return cell;
    };

    MarkedArgumentBuffer kept;
    BlockDirectory* directory;
    BlockDirectory* directoryOfDropped;
    {
        DeferGCForAWhile deferGC(vm);
        auto createKept = [&] {
            JSBigInt* cell = create(lengthOfKept);
            kept.appendWithCrashOnOverflow(cell);
            return &cell->markedBlock();
        };
        for (unsigned count = 0; count < 300; ++count)
            createKept();
        MarkedBlock* block = createKept();
        MarkedBlock* next;
        while ((next = createKept()) == block) { }
        block = next;
        unsigned cellsPerBlock = 1;
        while ((next = createKept()) == block)
            ++cellsPerBlock;
        directory = &directoryOf(kept.last().asCell());
        unsigned cellsInLastBlock = 1;
        while (numberOfBlocks(*directory) < capacityOfLargeListOfBlocks || cellsInLastBlock < cellsPerBlock) {
            block = next;
            next = createKept();
            cellsInLastBlock = next == block ? cellsInLastBlock + 1 : 1;
        }
        AOT_TEST_CHECK(numberOfBlocks(*directory) == capacityOfLargeListOfBlocks);

        for (unsigned count = 0; count < 200; ++count)
            create(lengthOfDropped);
        directoryOfDropped = &directoryOf(create(lengthOfDropped));
    }
    vm.heap.collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(numberOfBlocks(*directory) == capacityOfLargeListOfBlocks);
    unsigned blocksOfDropped = numberOfBlocks(*directoryOfDropped);
    AOT_TEST_CHECK(blocksOfDropped);
    AOT_TEST_CHECK(vm.heap.objectSpace().blocks().set().size() < 4000);

    DeferGCForAWhile deferGC(vm);
    LargePiecesOfMalloc pieces;
    AOT_TEST_CHECK(!JSBigInt::tryCreateWithLength(vm, lengthOfKept));
    AOT_TEST_CHECK(numberOfBlocks(*directory) == capacityOfLargeListOfBlocks);
#if !BUSE(HARDENED_MALLOC)
    // With HARDENED_MALLOC no block is stolen, and an empty one of any directory retires (LocalAllocator::tryAllocateWithoutCollecting()).
    AOT_TEST_CHECK(numberOfBlocks(*directoryOfDropped) == blocksOfDropped);
#endif

    pieces.giveBack();
    AOT_TEST_CHECK(JSBigInt::tryCreateWithLength(vm, lengthOfKept));
    AOT_TEST_CHECK(numberOfBlocks(*directory) == capacityOfLargeListOfBlocks + 1);
}

#endif

static void checkBitsGrowForListOfBlocksThatGrewBeforeItsBlock()
{
    TestVM test;
    VM& vm = test.vm();
    DeferGCForAWhile deferGC(vm);
    constexpr unsigned length = 100;
    auto create = [&] {
        JSBigInt* cell = JSBigInt::tryCreateWithLength(vm, length);
        AOT_TEST_CHECK(cell && !cell->isPreciseAllocation());
        return cell;
    };
    JSBigInt* cell = create();
    for (unsigned count = 0; count < 300; ++count)
        cell = create();
    BlockDirectory& directory = *cell->markedBlock().handle().directory();
    directory.assertMayAccessBitsUnlocked();
    unsigned blocksBefore = 0;
    directory.forEachBlock([&](MarkedBlock::Handle*) {
        ++blocksBefore;
    });

    constexpr unsigned blocksToAdd = 100;
    unsigned blocksAdded = 0;
    Vector<MarkedBlock::Handle*> added;
    while (blocksAdded < blocksToAdd) {
        AOT_TEST_CHECK(directory.tryMakeRoomForBlock());
        MarkedBlock* block = &cell->markedBlock();
        cell = create();
        if (&cell->markedBlock() != block) {
            AOT_TEST_CHECK(cell->markedBlock().handle().directory() == &directory);
            added.append(&cell->markedBlock().handle());
            ++blocksAdded;
        }
    }

    unsigned blocksAfter = 0;
    directory.forEachBlock([&](MarkedBlock::Handle* handle) {
        ++blocksAfter;
        AOT_TEST_CHECK(handle->directory() == &directory);
    });
    AOT_TEST_CHECK(blocksAfter == blocksBefore + blocksToAdd);
    for (MarkedBlock::Handle* handle : added)
        AOT_TEST_CHECK(directory.isLive(handle));
}

static bool covers(MarkedBlockCage::Indices indices, uintptr_t base, const void* pointer, size_t size)
{
    uint32_t first = MarkedBlockCage::encode(base, pointer);
    uint32_t last = MarkedBlockCage::encode(base, static_cast<const uint8_t*>(pointer) + size - 8);
    return first - indices.first < indices.count && last - indices.first < indices.count;
}

static void checkUsedIndicesCoverAllocations()
{
    MarkedBlockCage cage;
    AOT_TEST_CHECK(cage.base() && !(cage.base() % MarkedBlockCage::maxSize) && cage.size() == cageSizeInMB * MB);
    AOT_TEST_CHECK(!cage.usedIndices().count);

    void* block = cage.tryAllocateAligned(blockSize, blockSize);
    AOT_TEST_CHECK(block && cage.contains(block));
    MarkedBlockCage::Indices afterOneBlock = cage.usedIndices();
    AOT_TEST_CHECK(afterOneBlock.base == cage.base() && afterOneBlock.first == MarkedBlockCage::encode(cage.base(), block) && afterOneBlock.count == blockSize >> MarkedBlockCage::shift);
    AOT_TEST_CHECK(afterOneBlock.first >= MarkedBlockCage::minIndex);

    void* memory = cage.tryAllocate(100 * KB);
    void* moved = cage.tryReallocate(cage.tryAllocate(KB), 3 * MB);
    AOT_TEST_CHECK(memory && moved);
    MarkedBlockCage::Indices indices = cage.usedIndices();
    AOT_TEST_CHECK(covers(indices, cage.base(), block, blockSize) && covers(indices, cage.base(), memory, 100 * KB) && covers(indices, cage.base(), moved, 3 * MB));
    AOT_TEST_CHECK(static_cast<uint64_t>(indices.first) + indices.count <= (cage.start() - cage.base() + cage.size()) >> MarkedBlockCage::shift);

    cage.free(block);
    cage.free(memory);
    cage.free(moved);
}

static void checkEveryCellIsInside()
{
    TestVM test;
    test.createRealm();
    unsigned numberOfCells = 0;
    unsigned numberOfStructures = 0;
    HeapIterationScope iterationScope(test.vm().heap);
    test.vm().heap.objectSpace().forEachLiveCell(iterationScope, [&](HeapCell* cell, HeapCell::Kind kind) {
        if (!isJSCellKind(kind))
            return IterationStatus::Continue;
        ++numberOfCells;
        bool isStructure = static_cast<JSCell*>(cell)->type() == StructureType;
        numberOfStructures += isStructure;
        AOT_TEST_CHECK(isStructure != test.cage().contains(cell));
        AOT_TEST_CHECK(isStructure || cageBaseOf(cell) == test.cage().base());
        return IterationStatus::Continue;
    });
    AOT_TEST_CHECK(numberOfStructures > 100 && numberOfCells > 2 * numberOfStructures);
}

#if OS(LINUX)
extern "C" char _end;

static void checkNoAddressInImageNamesCell()
{
    uintptr_t endOfImage = std::bit_cast<uintptr_t>(&_end);
    if (endOfImage > std::numeric_limits<uint32_t>::max())
        return;
    TestVM test;
    test.createRealm();
    MarkedBlockCage::Indices indices = test.cage().usedIndices();
    AOT_TEST_CHECK(indices.count && indices.first >= endOfImage);
    AOT_TEST_CHECK(test.cage().start() - test.cage().base() == MarkedBlockCage::distanceOfStartFromBase());
}
#endif

static void checkPreciseCellIsInside()
{
    TestVM test;
    JSBigInt* bigInt = JSBigInt::tryCreateWithLength(test.vm(), 200 * KB / sizeof(JSBigInt::Digit));
    AOT_TEST_CHECK(bigInt && bigInt->isPreciseAllocation() && !bigInt->preciseAllocation().isLowerTierPrecise());
    AOT_TEST_CHECK(test.cage().contains(bigInt) && test.cage().contains(reinterpret_cast<uint8_t*>(bigInt) + 200 * KB));
    AOT_TEST_CHECK(MarkedBlockCage::decode(test.cage().base(), MarkedBlockCage::encode(test.cage().base(), bigInt)) == bigInt);
}

static void checkLowerTierCellIsInside()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    NakedPtr<Exception> exception;
    JSValue collator = evaluate(realm, makeSource("new Intl.Collator"_s, SourceOrigin { }, SourceTaintedOrigin::Untainted), JSValue(), exception);
    AOT_TEST_CHECK(!exception && collator.isCell());
    JSCell* cell = collator.asCell();
    AOT_TEST_CHECK(cell->isPreciseAllocation() && cell->preciseAllocation().isLowerTierPrecise());
    AOT_TEST_CHECK(test.cage().contains(cell));
}

static void checkButterflyIsOutside()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    JSArray* array = JSArray::tryCreate(test.vm(), realm->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 1000000);
    AOT_TEST_CHECK(array && test.cage().contains(array) && !test.cage().contains(array->butterfly()));

    JSArray* smallArray = JSArray::tryCreate(test.vm(), realm->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 4);
    AOT_TEST_CHECK(smallArray && test.cage().contains(smallArray) && !test.cage().contains(smallArray->butterfly()));
}

static void checkSecondHeapGetsItsOwnBase()
{
    TestVM first;
    TestVM second;
    AOT_TEST_CHECK(first.cage().base() && second.cage().base() && first.cage().base() != second.cage().base());
    AOT_TEST_CHECK(first.cage().size() == cageSizeInMB * MB && second.cage().size() == cageSizeInMB * MB);

    JSCell* cellOfFirst = first.vm().smallStrings.emptyString();
    JSCell* cellOfSecond = second.vm().smallStrings.emptyString();
    AOT_TEST_CHECK(first.cage().contains(cellOfFirst) && !first.cage().contains(cellOfSecond));
    AOT_TEST_CHECK(second.cage().contains(cellOfSecond) && !second.cage().contains(cellOfFirst));
}

static void checkReserveIsKeptOnceHalfFull()
{
    TestVM test;
    MarkedBlockCage& cage = test.cage();
    cage.keepReserveOnceHalfFull();
    AOT_TEST_CHECK(!cage.reserveSize() && !cage.releaseReserve());

    Vector<void*> blocks;
    uintptr_t middle = cage.start() + cage.size() / 2;
    do {
        blocks.append(cage.tryAllocateAligned(blockSize, blockSize));
        AOT_TEST_CHECK(blocks.last() && blocks.size() <= cage.size() / blockSize);
    } while (std::bit_cast<uintptr_t>(blocks.last()) + blockSize <= middle);

    constexpr size_t whole = 4 * MB;
    static_assert(cageSizeInMB * MB / 64 == whole);
    cage.keepReserveOnceHalfFull();
    AOT_TEST_CHECK(cage.reserveSize() == blockSize);
    for (size_t count = 0; count < 2 * whole / blockSize; ++count)
        cage.keepReserveOnceHalfFull();
    AOT_TEST_CHECK(cage.reserveSize() == whole);

    AOT_TEST_CHECK(cage.releaseReserve() && cage.reserveSize() == whole / 4 && !cage.releaseReserve());
    cage.keepReserveOnceHalfFull();
    AOT_TEST_CHECK(cage.reserveSize() == whole / 4);
    AOT_TEST_CHECK(cage.releaseLastReserve() && !cage.reserveSize() && !cage.releaseLastReserve() && !cage.releaseReserve());
    cage.keepReserveOnceHalfFull();
    AOT_TEST_CHECK(!cage.reserveSize());
    cage.didThrowOutOfMemoryError();
    cage.keepReserveOnceHalfFull();
    AOT_TEST_CHECK(cage.reserveSize() == blockSize);
    for (void* block : blocks)
        cage.free(block);
}

static void checkInfallibleScopeUsesReserve()
{
    TestVM test;
    VM& vm = test.vm();
    MarkedBlockCage& cage = test.cage();
    VMTraps& traps = vm.traps();
    constexpr unsigned shortLength = 1;
    constexpr unsigned longLength = 4 * KB / sizeof(JSBigInt::Digit);
    constexpr unsigned lengthOfLargeCell = 900 * KB / sizeof(JSBigInt::Digit);
    {
        DeferGCForAWhile deferGC(vm);
        while (JSBigInt::tryCreateWithLength(vm, shortLength)) { }
        size_t whole = cage.reserveSize();
        AOT_TEST_CHECK(whole && !JSBigInt::tryCreateWithLength(vm, longLength));
        AOT_TEST_CHECK(cage.reserveSize() == whole && !traps.needsOutOfMemoryError() && !cage.allocationsAreInfallible());
        {
            MarkedBlockCage::InfallibleAllocationScope scope(cage);
            AOT_TEST_CHECK(cage.allocationsAreInfallible());
            for (unsigned length : { shortLength, longLength }) {
                JSBigInt* bigInt = JSBigInt::tryCreateWithLength(vm, length);
                AOT_TEST_CHECK(bigInt && cage.contains(bigInt) && !bigInt->isPreciseAllocation());
            }
            JSBigInt* large = JSBigInt::tryCreateWithLength(vm, lengthOfLargeCell);
            AOT_TEST_CHECK(large && cage.contains(large) && large->isPreciseAllocation());
        }
        AOT_TEST_CHECK(!cage.allocationsAreInfallible() && cage.reserveSize() < whole && traps.needsOutOfMemoryError() && cage.owesCollection());
        AOT_TEST_CHECK(!cage.tryTakeBackOutOfMemoryError(vm) && traps.needsOutOfMemoryError());
    }
#if BUSE(HARDENED_MALLOC)
    // The collection makes room for cells of the same kinds alone. The reserve would be for any kind.
    AOT_TEST_CHECK(!cage.tryTakeBackOutOfMemoryError(vm) && traps.needsOutOfMemoryError());
    AOT_TEST_CHECK(JSBigInt::tryCreateWithLength(vm, shortLength));
    vm.heap.objectSpace().releaseRetiredMemory();
    cage.didFindNoRoomWithoutCollecting();
#endif
    AOT_TEST_CHECK(cage.tryTakeBackOutOfMemoryError(vm));
    AOT_TEST_CHECK(!traps.needsOutOfMemoryError() && !cage.owesCollection() && cage.reserveSize());
}

static void fillSmallSizeClasses(VM& vm)
{
    for (unsigned length = 1; length <= 64; ++length) {
        while (JSBigInt::tryCreateWithLength(vm, length)) { }
    }
}

static void checkConstantsAreCompiledInFullCage()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    DeferGCForAWhile deferGC(test.vm());
    fillSmallSizeClasses(test.vm());
    NakedPtr<Exception> exception;
    JSValue result = evaluate(realm, makeSource("[1.5, 2.5].length + ['a', 'b', 'c'].length + Number(123456789012345678901234567890n % 7n)"_s, SourceOrigin { }, SourceTaintedOrigin::Untainted), JSValue(), exception);
    AOT_TEST_CHECK(!exception && result.isInt32() && result.asInt32() == 5);
}

static void checkErrorWaitsAtFunctionEntriesAlone()
{
    TestVM test;
    VMTraps& traps = test.vm().traps();
    void* marker = std::bit_cast<void*>(StackManager::StopRequestMarkerValue);
    StackManager::Mirror mirror;
    traps.registerMirror(mirror);
    AOT_TEST_CHECK(!traps.needsOutOfMemoryError() && !traps.stopsAtEveryPoll() && mirror.trapAwareSoftStackLimit() == traps.softStackLimit());

    traps.setNeedsOutOfMemoryError(true);
    AOT_TEST_CHECK(traps.needsOutOfMemoryError() && !traps.stopsAtEveryPoll() && mirror.trapAwareSoftStackLimit() == marker && mirror.softStackLimit() == traps.softStackLimit());

    traps.requestStop();
    AOT_TEST_CHECK(traps.stopsAtEveryPoll() && mirror.trapAwareSoftStackLimit() == marker);
    traps.cancelStop();
    AOT_TEST_CHECK(traps.needsOutOfMemoryError() && !traps.stopsAtEveryPoll() && mirror.trapAwareSoftStackLimit() == marker);

    StackManager::Mirror later;
    traps.registerMirror(later);
    AOT_TEST_CHECK(later.trapAwareSoftStackLimit() == marker);

    traps.requestStop();
    traps.setNeedsOutOfMemoryError(false);
    AOT_TEST_CHECK(!traps.needsOutOfMemoryError() && mirror.trapAwareSoftStackLimit() == marker);
    traps.cancelStop();
    AOT_TEST_CHECK(mirror.trapAwareSoftStackLimit() == traps.softStackLimit() && later.trapAwareSoftStackLimit() == traps.softStackLimit());

    traps.setNeedsOutOfMemoryError(true);
    traps.setNeedsOutOfMemoryError(false);
    AOT_TEST_CHECK(mirror.trapAwareSoftStackLimit() == traps.softStackLimit());
    traps.unregisterMirror(later);
    traps.unregisterMirror(mirror);
}

static void checkErrorIsOwedOnceCollectionsBuyNextToNothing()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    VMTraps& traps = vm.traps();
    auto much = [&] {
        return vm.heap.objectSpace().capacity() / 64;
    };
    auto isOwedWhenNoRoomIsFoundAfterAllocating = [&](size_t bytes) {
        if (bytes)
            vm.heap.didAllocate(bytes);
        test.cage().didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Cells);
        return traps.needsOutOfMemoryError();
    };
    auto isOwedAfterThreeTimesLittle = [&] {
        bool isOwed = false;
        for (unsigned times = 0; times < 3; ++times)
            isOwed |= isOwedWhenNoRoomIsFoundAfterAllocating(much() - 1);
        return isOwed;
    };
    AOT_TEST_CHECK(much() > 1);

    AOT_TEST_CHECK(!isOwedWhenNoRoomIsFoundAfterAllocating(much()) && !isOwedAfterThreeTimesLittle());
    AOT_TEST_CHECK(!isOwedWhenNoRoomIsFoundAfterAllocating(0) && !isOwedWhenNoRoomIsFoundAfterAllocating(0));
    AOT_TEST_CHECK(isOwedWhenNoRoomIsFoundAfterAllocating(1));
    traps.setNeedsOutOfMemoryError(false);

    AOT_TEST_CHECK(!isOwedWhenNoRoomIsFoundAfterAllocating(much()) && !isOwedAfterThreeTimesLittle());
    AOT_TEST_CHECK(!isOwedWhenNoRoomIsFoundAfterAllocating(much()) && !isOwedAfterThreeTimesLittle());
    AOT_TEST_CHECK(isOwedWhenNoRoomIsFoundAfterAllocating(much() - 1));
    traps.setNeedsOutOfMemoryError(false);

    AOT_TEST_CHECK(!isOwedWhenNoRoomIsFoundAfterAllocating(much()) && !isOwedAfterThreeTimesLittle());
    AOT_TEST_CHECK(createOutOfMemoryError(realm));
    AOT_TEST_CHECK(!isOwedAfterThreeTimesLittle());
    AOT_TEST_CHECK(isOwedWhenNoRoomIsFoundAfterAllocating(much() - 1));
    traps.setNeedsOutOfMemoryError(false);
}

template<bool isSettled>
static void checkErrorOfAnotherRequestAndErrorOwedForCells()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    auto findNoRoomAfterAllocating = [&](size_t bytes) {
        vm.heap.didAllocate(bytes);
        test.cage().didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Cells);
    };
    findNoRoomAfterAllocating(vm.heap.objectSpace().capacity() / 64);
    for (unsigned times = 0; times < 4; ++times)
        findNoRoomAfterAllocating(1);
    AOT_TEST_CHECK(vm.traps().needsOutOfMemoryError());
    AOT_TEST_CHECK(createOutOfMemoryError(realm));
    AOT_TEST_CHECK(vm.traps().needsOutOfMemoryError() == !isSettled);
    vm.traps().setNeedsOutOfMemoryError(false);
}

static void checkErrorOwedByBarrenCollectionsIsOfferedToPollOnce()
{
    TestVM test;
    test.createRealm();
    VM& vm = test.vm();
    VMTraps& traps = vm.traps();
    MarkedBlockCage& cage = test.cage();
    auto findNoRoomAfterAllocating = [&](size_t bytes) {
        vm.heap.didAllocate(bytes);
        cage.didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Cells);
    };
    findNoRoomAfterAllocating(vm.heap.objectSpace().capacity() / 64);
    for (unsigned times = 0; times < 4; ++times) {
        AOT_TEST_CHECK(!traps.needsOutOfMemoryError() && !cage.errorWaitsForPoll());
        findNoRoomAfterAllocating(1);
    }
    AOT_TEST_CHECK(traps.needsOutOfMemoryError() && cage.errorWaitsForPoll());
    AOT_TEST_CHECK(cage.tryTakeBackOutOfMemoryErrorAtPoll(vm));
    AOT_TEST_CHECK(!traps.needsOutOfMemoryError() && !cage.errorWaitsForPoll());

    findNoRoomAfterAllocating(1);
    AOT_TEST_CHECK(traps.needsOutOfMemoryError() && !cage.errorWaitsForPoll());
    AOT_TEST_CHECK(!cage.tryTakeBackOutOfMemoryErrorAtPoll(vm) && traps.needsOutOfMemoryError());
    traps.setNeedsOutOfMemoryError(false);

    findNoRoomAfterAllocating(vm.heap.objectSpace().capacity() / 64);
    for (unsigned times = 0; times < 4; ++times)
        findNoRoomAfterAllocating(1);
    AOT_TEST_CHECK(traps.needsOutOfMemoryError() && cage.errorWaitsForPoll());
    findNoRoomAfterAllocating(1);
    AOT_TEST_CHECK(traps.needsOutOfMemoryError() && !cage.errorWaitsForPoll());
    traps.setNeedsOutOfMemoryError(false);
}

static void runOutOfStructures(VM& vm)
{
    StructureAlignedMemoryAllocator::releaseReserve();
    AOT_TEST_CHECK(StructureAlignedMemoryAllocator::tryRestoreReleasedReserve());

    AOT_TEST_CHECK(StructureAlignedMemoryAllocator::releaseReserve());
    vm.heap.cage().addExhaustedHeap(MarkedBlockCage::ExhaustedHeap::Structures);
    vm.traps().setNeedsOutOfMemoryError(true);
}

static bool throwErrorIfOwed(VM& vm, JSGlobalObject* realm)
{
    auto topScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    bool hasThrown = [&] {
        auto scope = DECLARE_THROW_SCOPE(vm);
        return throwOutOfMemoryErrorIfOwed(vm, realm, scope);
    }();
    AOT_TEST_CHECK(hasThrown == !!topScope.exception());
    topScope.clearException();
    return hasThrown;
}

// The process ends in the handler, and its exit status is the test's result.
static void checkProcessEndsIn(const Invocable<void()> auto& settle)
{
    MarkedBlockCage::setExhaustionHandler([] {
        std::_Exit(EXIT_SUCCESS);
    });
    settle();
    failNativeTest(__FILE__, __LINE__, "the process ends");
}

static void checkErrorOwedForStructuresEndsProcess()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();

    runOutOfStructures(vm);
    checkProcessEndsIn([&] { throwErrorIfOwed(vm, realm); });
}

static void checkErrorOfAnotherRequestThatSettlesStructuresAndTablesEndsProcess()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();

    runOutOfStructures(vm);
    test.cage().addExhaustedHeap(MarkedBlockCage::ExhaustedHeap::Tables);
    checkProcessEndsIn([&] { createOutOfMemoryError(realm); });
}

static void checkErrorThatBarrenCollectionsOweForStructuresEndsProcess()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    MarkedBlockCage& cage = test.cage();
    auto findNoRoomAfterAllocating = [&](size_t bytes) {
        vm.heap.didAllocate(bytes);
        cage.didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Structures);
    };
    findNoRoomAfterAllocating(vm.heap.objectSpace().capacity() / 64);
    for (unsigned times = 0; times < 5; ++times)
        findNoRoomAfterAllocating(1);

    runOutOfStructures(vm);
    AOT_TEST_CHECK(!cage.tryTakeBackOutOfMemoryErrorAtPoll(vm) && cage.describeExhaustedLimit().contains("Structures"_s));
    checkProcessEndsIn([&] { throwErrorIfOwed(vm, realm); });
}

static void checkEndForStructuresWaitsForTheCollectionThatIsOwed()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    MarkedBlockCage& cage = test.cage();

    {
        DeferGCForAWhile deferGC(vm);
        cage.didFindNoRoomWithoutCollecting();
        runOutOfStructures(vm);
        AOT_TEST_CHECK(cage.errorWaitsForPoll() && !throwErrorIfOwed(vm, realm));
        AOT_TEST_CHECK(cage.tryTakeBackOutOfMemoryErrorAtPoll(vm) && vm.traps().needsOutOfMemoryError());
    }
    AOT_TEST_CHECK(cage.tryTakeBackOutOfMemoryErrorAtPoll(vm));
    AOT_TEST_CHECK(!vm.traps().needsOutOfMemoryError() && !cage.errorWaitsForPoll());

    vm.traps().setNeedsOutOfMemoryError(true);
    AOT_TEST_CHECK(throwErrorIfOwed(vm, realm) && !vm.traps().needsOutOfMemoryError());
}

static void checkErrorForCellsThatWaitsForPollLeavesProcessRunning()
{
    TestVM test;
    test.createRealm();
    VM& vm = test.vm();
    MarkedBlockCage& cage = test.cage();
    auto findNoRoomAfterAllocating = [&](size_t bytes) {
        vm.heap.didAllocate(bytes);
        cage.didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Cells);
    };
    findNoRoomAfterAllocating(vm.heap.objectSpace().capacity() / 64);
    for (unsigned times = 0; times < 4; ++times)
        findNoRoomAfterAllocating(1);
    AOT_TEST_CHECK(cage.errorWaitsForPoll());

    didThrowOwedOutOfMemoryError(vm);
    AOT_TEST_CHECK(!vm.traps().needsOutOfMemoryError() && !cage.errorWaitsForPoll());
}

static void checkPollTakesBackOnceWhatBarrenCollectionsOweForStructures()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    MarkedBlockCage& cage = test.cage();
    auto findNoRoomAfterAllocating = [&](size_t bytes) {
        vm.heap.didAllocate(bytes);
        cage.didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Structures);
    };
    findNoRoomAfterAllocating(vm.heap.objectSpace().capacity() / 64);
    for (unsigned times = 0; times < 4; ++times)
        findNoRoomAfterAllocating(1);
    AOT_TEST_CHECK(cage.errorWaitsForPoll() && cage.tryTakeBackOutOfMemoryErrorAtPoll(vm) && !vm.traps().needsOutOfMemoryError());

    findNoRoomAfterAllocating(1);
    AOT_TEST_CHECK(!cage.tryTakeBackOutOfMemoryErrorAtPoll(vm));
    checkProcessEndsIn([&] { throwErrorIfOwed(vm, realm); });
}

static void checkReserveOfStructuresThatAnotherVMRestoredTakesErrorBack()
{
    TestVM test;
    test.createRealm();
    VM& vm = test.vm();

    runOutOfStructures(vm);
    AOT_TEST_CHECK(StructureAlignedMemoryAllocator::tryRestoreReleasedReserve());
    AOT_TEST_CHECK(test.cage().tryTakeBackOutOfMemoryErrorAtPoll(vm) && !vm.traps().needsOutOfMemoryError());
}

static void checkReserveOfStructuresIsWholeAgainBehindVMThatWasOwedError()
{
    {
        TestVM test;
        runOutOfStructures(test.vm());
    }
    AOT_TEST_CHECK(StructureAlignedMemoryAllocator::releaseReserve());
}

static void checkTerminationGoesBeforeEndForStructures()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    vm.ensureTerminationException();

    runOutOfStructures(vm);
    {
        auto topScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        vm.notifyNeedTermination();
        bool hasThrown = [&] {
            auto scope = DECLARE_THROW_SCOPE(vm);
            return throwOutOfMemoryErrorIfOwed(vm, realm, scope);
        }();
        AOT_TEST_CHECK(hasThrown && topScope.exception() && vm.hasPendingTerminationException());
        AOT_TEST_CHECK(vm.cancelTermination() && vm.traps().needsOutOfMemoryError());
    }
    checkProcessEndsIn([&] { throwErrorIfOwed(vm, realm); });
}

static void checkBarrenCollectionsForStructuresEndNoThreadAlone()
{
    TestVM test;
    test.createRealm();
    VM& vm = test.vm();
    MarkedBlockCage::setLastReserveHandler([](VM&) {
        failNativeTest(__FILE__, __LINE__, "the thread is not asked to end alone");
    });
    checkProcessEndsIn([&] {
        for (unsigned times = 0; times <= 16; ++times) {
            vm.heap.didAllocate(1);
            test.cage().didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Structures);
        }
    });
}

static void checkErrorStaysOwedForStructuresBehindLastReserveOfCells()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    MarkedBlockCage& cage = test.cage();

    uintptr_t middle = cage.start() + cage.size() / 2;
    while (std::bit_cast<uintptr_t>(cage.tryAllocateAligned(blockSize, blockSize)) - cage.start() < middle - cage.start()) { }
    cage.keepReserveOnceHalfFull();
    AOT_TEST_CHECK(cage.reserveSize() && cage.releaseLastReserve());

    runOutOfStructures(vm);
    AOT_TEST_CHECK(!cage.tryTakeBackOutOfMemoryErrorAtPoll(vm));
    checkProcessEndsIn([&] { throwErrorIfOwed(vm, realm); });
}

static void checkRangeIsReused()
{
    uintptr_t baseOfFirst;
    {
        TestVM first;
        first.createRealm();
        baseOfFirst = first.cage().base();
    }
    TestVM second;
    second.createRealm();
    AOT_TEST_CHECK(baseOfFirst && second.cage().base() == baseOfFirst);
}

static void checkBlocksToFillAreFreshBlocksOfTheCage()
{
    uintptr_t base;
    {
        CagedAlignedMemoryAllocator allocator;
        base = allocator.cage().base();
        AOT_TEST_CHECK(base && Options::useWarmUpMarkedBlocks() && Options::warmUpMarkedBlockCount());
        unsigned numberOfBlocks = 4 * (Options::warmUpMarkedBlockStartAfterBlocks() + Options::warmUpMarkedBlockCount());
        HashSet<void*> blocks;
        for (unsigned count = 0; count < numberOfBlocks; ++count) {
            void* block = allocator.tryAllocateBlockToFill();
            AOT_TEST_CHECK(block && allocator.cage().contains(block) && !(std::bit_cast<uintptr_t>(block) % blockSize) && blocks.add(block).isNewEntry);
            const uint64_t* words = static_cast<const uint64_t*>(block);
            for (size_t index = 0; index < blockSize / sizeof(uint64_t); ++index)
                AOT_TEST_CHECK(!words[index]);
            fill(block, blockSize, static_cast<uint8_t>(count));
            if (!(count % 24))
                WTF::sleep(1_ms);
        }
        unsigned count = 0;
        for (void* block : blocks)
            count += isFilled(block, blockSize, *static_cast<uint8_t*>(block));
        AOT_TEST_CHECK(count == blocks.size());
        for (void* block : blocks)
            allocator.freeAlignedMemory(block);
    }
    CagedAlignedMemoryAllocator next;
    AOT_TEST_CHECK(next.cage().base() == base);
    void* block = next.tryAllocateBlockToFill();
    AOT_TEST_CHECK(block && next.cage().contains(block));
    next.freeAlignedMemory(block);
}

#if !ENABLE(MALLOC_HEAP_BREAKDOWN)
static void checkOtherAllocatorWarmsUpWithTheCage()
{
    auto takeBlockOutsideTheCage = [] {
        FastMallocAlignedMemoryAllocator outside;
        void* block = outside.tryAllocateAlignedMemory(blockSize, blockSize);
        AOT_TEST_CHECK(block);
        outside.freeAlignedMemory(block);
    };
    auto waitForSupply = [] {
        for (unsigned attempt = 0; attempt < 2000 && !warmUpMarkedBlockCountForTesting(); ++attempt)
            WTF::sleep(1_ms);
        return warmUpMarkedBlockCountForTesting();
    };
    AOT_TEST_CHECK(warmUpMarkedBlocksAreEnabledForTesting() && Options::warmUpMarkedBlockStartAfterBlocks() > 2);
    takeBlockOutsideTheCage();
    WTF::sleep(20_ms);
    AOT_TEST_CHECK(!warmUpMarkedBlockCountForTesting());

    CagedAlignedMemoryAllocator allocator;
    Vector<void*> blocks;
    for (unsigned count = 0; count < Options::warmUpMarkedBlockStartAfterBlocks(); ++count)
        blocks.append(allocator.tryAllocateBlockToFill());
    takeBlockOutsideTheCage();
    AOT_TEST_CHECK(waitForSupply());
    for (void* block : blocks) {
        AOT_TEST_CHECK(block);
        allocator.freeAlignedMemory(block);
    }
}
#endif

namespace {

enum class CellKind : bool { InBlock, Precise };
enum class WordForm : uint8_t { Pointer, IndexInLowHalf, IndexInHighHalf, Offset, OffsetIntoCell };

constexpr unsigned numberOfCandidates = 32;
using Words = std::array<uint64_t, numberOfCandidates>;

} // anonymous namespace

static uint64_t wordFor(uintptr_t base, uint32_t index, WordForm form)
{
    switch (form) {
    case WordForm::Pointer:
        return std::bit_cast<uintptr_t>(MarkedBlockCage::decode(base, index));
    case WordForm::IndexInLowHalf:
        return index;
    case WordForm::IndexInHighHalf:
        return static_cast<uint64_t>(index) << 32;
    case WordForm::Offset:
        return static_cast<uint64_t>(index) << MarkedBlockCage::shift;
    case WordForm::OffsetIntoCell:
        return (static_cast<uint64_t>(index) << MarkedBlockCage::shift) + 8;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static uint32_t indexIn(uint64_t word, WordForm form)
{
    switch (form) {
    case WordForm::IndexInLowHalf:
        return static_cast<uint32_t>(word);
    case WordForm::IndexInHighHalf:
        return static_cast<uint32_t>(word >> 32);
    case WordForm::Pointer:
    case WordForm::Offset:
        return static_cast<uint32_t>(word >> MarkedBlockCage::shift);
    case WordForm::OffsetIntoCell:
        return static_cast<uint32_t>((word - 8) >> MarkedBlockCage::shift);
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static NEVER_INLINE void createUnreferencedCells(TestVM& test, JSGlobalObject* realm, CellKind kind, WordForm form, Words& words)
{
    for (uint64_t& word : words) {
        JSCell* cell = kind == CellKind::Precise ? static_cast<JSCell*>(JSBigInt::tryCreateWithLength(test.vm(), 200 * KB / sizeof(JSBigInt::Digit))) : constructEmptyObject(realm);
        AOT_TEST_CHECK(cell && cell->isPreciseAllocation() == (kind == CellKind::Precise));
        word = wordFor(test.cage().base(), MarkedBlockCage::encode(test.cage().base(), cell), form);
    }
}

static NEVER_INLINE unsigned countCellsMarkedThroughWords(CellKind kind, WordForm form)
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    Words created;
    createUnreferencedCells(test, realm, kind, form, created);

    volatile uint64_t wordsOnStack[numberOfCandidates];
    for (unsigned index = 0; index < numberOfCandidates; ++index) {
        wordsOnStack[index] = created[index];
        created[index] = 0;
    }
    test.vm().heap.collectNow(Sync, CollectionScope::Full);

    unsigned numberOfMarkedCells = 0;
    for (unsigned index = 0; index < numberOfCandidates; ++index)
        numberOfMarkedCells += HeapUtil::classifyWord(test.vm().heap, MarkedBlockCage::decode(test.cage().base(), indexIn(wordsOnStack[index], form))) == HeapUtil::WordKind::MarkedCell;
    return numberOfMarkedCells;
}

template<CellKind kind>
static void checkPointerKeepsCellsAlive()
{
    AOT_TEST_CHECK(countCellsMarkedThroughWords(kind, WordForm::Pointer) == numberOfCandidates);
}

template<CellKind kind, WordForm form>
static void checkWordKeepsNothingAlive()
{
    AOT_TEST_CHECK(countCellsMarkedThroughWords(kind, form) < numberOfCandidates / 2);
}

template<void (*body)()>
static constexpr void (*withCage)() = runInProcessWithCage<body>;

std::span<const NativeTest> heapCageTests()
{
    static constexpr NativeTest tests[] = {
        { "heap-cage/reserved-range/aligned-and-sized"_s, testRangeIsAlignedAndSized },
        { "heap-cage/reserved-range/prefix-is-never-allocated"_s, testPrefixIsNeverAllocated },
        { "heap-cage/reserved-range/blocks-are-aligned"_s, testBlocksAreAligned },
        { "heap-cage/reserved-range/any-size"_s, testAnySize },
        { "heap-cage/reserved-range/reallocate-keeps-bytes"_s, testReallocateKeepsBytes },
        { "heap-cage/reserved-range/free-then-allocate-again"_s, testFreeThenAllocateAgain },
        { "heap-cage/reserved-range/takes-what-the-budget-leaves"_s, testRangeTakesWhatBudgetLeaves },
        { "heap-cage/reserved-range/exhaustion-returns-null"_s, testExhaustionReturnsNull },
        { "heap-cage/reserved-range/grows-by-segments"_s, testRangeGrowsBySegments },
#if OS(LINUX) && USE(MIMALLOC)
        { "heap-cage/reserved-range/reserved-whole-has-access-in-its-segments-only"_s, testRangeReservedWholeHasAccessInItsSegmentsOnly },
        { "heap-cage/reserved-range/commits-on-demand-has-access-to-what-is-used"_s, testRangeThatCommitsOnDemandHasAccessToWhatIsUsed },
        { "heap-cage/reserved-range/releasing-free-memory-purges-no-other-range"_s, testReleasingFreeMemoryPurgesNoOtherRange },
#endif
        { "heap-cage/reserved-range/random-windows-lie-far-apart"_s, testRandomWindowsLieFarApart },
#if OS(LINUX) && !ENABLE(AOT_GUARDED_PAGES)
        { "heap-cage/pages-of-a-vm/pieces-of-one-mapping-go-together"_s, testPiecesOfOneMappingGoTogether },
        { "heap-cage/pages-of-a-vm/a-piece-that-goes-early-leaves-its-neighbors"_s, testEarlyReleasedPieceLeavesNeighbors },
#endif
        { "heap-cage/cage/encode-decode-round-trip"_s, testEncodeDecodeRoundTrip },
        { "heap-cage/cage/base-of-any-cell"_s, testBaseOfAnyCell },
        { "heap-cage/cage/off-without-compiled-code"_s, testCageIsOffWithoutCompiledCode },
#if OS(LINUX) && !ASAN_ENABLED && USE(MIMALLOC)
        { markStackTest, testMarkStackThatCannotGrowSaysWhy },
        { lastWordsOnStructuresTest, testLastWordsOnStructuresTakeNoMemory },
        { "heap-cage/cage/shared-reserve-is-whole-again-behind-a-cage-that-threw"_s, runInProcessWithSharedRange<checkSharedReserveIsWholeAgainBehindCageThatThrew> },
        { "heap-cage/cage/shared-reserve-is-whole-again-behind-a-cage-that-stays"_s, runInProcessWithSharedRange<checkSharedReserveIsWholeAgainBehindCageThatStays> },
        { "heap-cage/cage/shared-reserve-holds-large-cells-of-several-cages"_s, runInProcessWithSharedRange<checkSharedReserveHoldsLargeCellsOfSeveralCages> },
        { "heap-cage/cage/cell-in-a-full-range-grows-into-the-shared-reserve"_s, runInProcessWithSharedRange<checkCellInFullRangeGrowsIntoSharedReserve> },
        { "heap-cage/cage/no-address-in-the-image-names-a-cell-under-a-limit-on-address-space"_s, runInProcessWithSharedRange<checkNoAddressInImageNamesCell> },
        { "heap-cage/cage/error-of-another-request-settles-cells-under-a-limit-on-address-space"_s, runInProcessWithSharedRange<checkErrorOfAnotherRequestAndErrorOwedForCells<true>> },
        { "heap-cage/tables/a-table-that-finds-no-memory-to-grow-stays-as-it-was"_s, checkTableIsUnchangedWhenGrowthFails },
        { "heap-cage/cage/set-of-blocks-without-memory-to-grow-takes-what-it-has-room-for"_s, runInProcessWithSharedRange<checkSetOfBlocksWithoutMemoryToGrowTakesWhatItHasRoomFor> },
        { setOfBlocksWithoutRoomTest, testSetOfBlocksWithoutRoomForBlockSaysWhy },
        { structureBlockWithoutRoomTest, testStructureBlockThatSetHasNoRoomForNamesLimitOnAddressSpace },
        { "heap-cage/cage/storage-gets-no-block-that-the-set-has-no-room-for"_s, runInProcessWithSharedRange<checkStorageGetsNoBlockThatSetHasNoRoomFor> },
        { listOfBlocksWithoutRoomTest, testListOfBlocksWithoutRoomForBlockSaysWhy },
        { "heap-cage/cage/directory-takes-no-block-that-its-list-has-no-room-for"_s, runInProcessWithSharedRange<checkDirectoryTakesNoBlockThatItsListHasNoRoomFor> },
#endif
        { "heap-cage/cage/used-indices-cover-allocations"_s, withCage<checkUsedIndicesCoverAllocations> },
        { "heap-cage/cage/every-cell-is-inside"_s, withCage<checkEveryCellIsInside> },
#if OS(LINUX)
        { "heap-cage/cage/no-address-in-the-image-names-a-cell"_s, withCage<checkNoAddressInImageNamesCell> },
#endif
        { "heap-cage/cage/precise-cell-is-inside"_s, withCage<checkPreciseCellIsInside> },
        { "heap-cage/cage/lower-tier-cell-is-inside"_s, withCage<checkLowerTierCellIsInside> },
        { "heap-cage/cage/butterfly-is-outside"_s, withCage<checkButterflyIsOutside> },
        { "heap-cage/cage/second-heap-gets-its-own-base"_s, withCage<checkSecondHeapGetsItsOwnBase> },
        { "heap-cage/cage/range-is-reused"_s, withCage<checkRangeIsReused> },
        { "heap-cage/cage/reserve-is-kept-once-half-full"_s, withCage<checkReserveIsKeptOnceHalfFull> },
        { "heap-cage/cage/bits-grow-for-a-list-of-blocks-that-grew-before-its-block"_s, withCage<checkBitsGrowForListOfBlocksThatGrewBeforeItsBlock> },
        { "heap-cage/cage/infallible-scope-uses-reserve"_s, withCage<checkInfallibleScopeUsesReserve> },
        { "heap-cage/cage/constants-are-compiled-in-full-cage"_s, withCage<checkConstantsAreCompiledInFullCage> },
        { "heap-cage/cage/error-waits-at-function-entries-alone"_s, withCage<checkErrorWaitsAtFunctionEntriesAlone> },
        { "heap-cage/cage/error-is-owed-once-collections-buy-next-to-nothing"_s, withCage<checkErrorIsOwedOnceCollectionsBuyNextToNothing> },
        { "heap-cage/cage/error-owed-by-barren-collections-is-offered-to-a-poll-once"_s, withCage<checkErrorOwedByBarrenCollectionsIsOfferedToPollOnce> },
        { "heap-cage/cage/error-owed-for-structures-ends-the-process"_s, withCage<checkErrorOwedForStructuresEndsProcess> },
        { "heap-cage/cage/error-of-another-request-that-settles-structures-and-tables-ends-the-process"_s, withCage<checkErrorOfAnotherRequestThatSettlesStructuresAndTablesEndsProcess> },
        { "heap-cage/cage/error-that-barren-collections-owe-for-structures-ends-the-process"_s, withCage<checkErrorThatBarrenCollectionsOweForStructuresEndsProcess> },
        { "heap-cage/cage/end-for-structures-waits-for-the-collection-that-is-owed"_s, withCage<checkEndForStructuresWaitsForTheCollectionThatIsOwed> },
        { "heap-cage/cage/error-for-cells-that-waits-for-a-poll-leaves-the-process-running"_s, withCage<checkErrorForCellsThatWaitsForPollLeavesProcessRunning> },
        { "heap-cage/cage/poll-takes-back-once-what-barren-collections-owe-for-structures"_s, withCage<checkPollTakesBackOnceWhatBarrenCollectionsOweForStructures> },
        { "heap-cage/cage/reserve-of-structures-that-another-vm-restored-takes-the-error-back"_s, withCage<checkReserveOfStructuresThatAnotherVMRestoredTakesErrorBack> },
        { "heap-cage/cage/reserve-of-structures-is-whole-again-behind-a-vm-that-was-owed-the-error"_s, withCage<checkReserveOfStructuresIsWholeAgainBehindVMThatWasOwedError> },
        { "heap-cage/cage/termination-goes-before-the-end-for-structures"_s, withCage<checkTerminationGoesBeforeEndForStructures> },
        { "heap-cage/cage/barren-collections-for-structures-end-no-thread-alone"_s, withCage<checkBarrenCollectionsForStructuresEndNoThreadAlone> },
        { "heap-cage/cage/error-stays-owed-for-structures-behind-the-last-reserve-of-cells"_s, withCage<checkErrorStaysOwedForStructuresBehindLastReserveOfCells> },
        { "heap-cage/cage/error-of-another-request-leaves-what-is-owed-for-cells"_s, withCage<checkErrorOfAnotherRequestAndErrorOwedForCells<false>> },
        { "heap-cage/cage/blocks-to-fill-are-fresh-blocks-of-the-cage"_s, withCage<checkBlocksToFillAreFreshBlocksOfTheCage> },
#if !ENABLE(MALLOC_HEAP_BREAKDOWN)
        { "heap-cage/cage/other-allocator-warms-up-with-the-cage"_s, withCage<checkOtherAllocatorWarmsUpWithTheCage> },
#endif
        { "heap-cage/scan/pointer-keeps-the-cell-alive"_s, withCage<checkPointerKeepsCellsAlive<CellKind::InBlock>> },
        { "heap-cage/scan/index-in-low-half-keeps-nothing-alive"_s, withCage<checkWordKeepsNothingAlive<CellKind::InBlock, WordForm::IndexInLowHalf>> },
        { "heap-cage/scan/index-in-high-half-keeps-nothing-alive"_s, withCage<checkWordKeepsNothingAlive<CellKind::InBlock, WordForm::IndexInHighHalf>> },
        { "heap-cage/scan/offset-from-base-keeps-nothing-alive"_s, withCage<checkWordKeepsNothingAlive<CellKind::InBlock, WordForm::Offset>> },
        { "heap-cage/scan/offset-into-cell-keeps-nothing-alive"_s, withCage<checkWordKeepsNothingAlive<CellKind::InBlock, WordForm::OffsetIntoCell>> },
        { "heap-cage/scan/pointer-keeps-the-precise-cell-alive"_s, withCage<checkPointerKeepsCellsAlive<CellKind::Precise>> },
        { "heap-cage/scan/precise-cell-index-in-low-half-keeps-nothing-alive"_s, withCage<checkWordKeepsNothingAlive<CellKind::Precise, WordForm::IndexInLowHalf>> },
        { "heap-cage/scan/precise-cell-index-in-high-half-keeps-nothing-alive"_s, withCage<checkWordKeepsNothingAlive<CellKind::Precise, WordForm::IndexInHighHalf>> },
        { "heap-cage/scan/precise-cell-offset-from-base-keeps-nothing-alive"_s, withCage<checkWordKeepsNothingAlive<CellKind::Precise, WordForm::Offset>> },
    };
    return tests;
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
