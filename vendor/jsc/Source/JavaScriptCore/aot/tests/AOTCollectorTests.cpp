/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTNativeTest.h"

#if ENABLE(AOT)

#include "AOTCellFormat.h"
#include "AOTChildProcess.h"
#include "AOTVector.h"
#include "Collector.h"
#include "DeferGCInlines.h"
#include "FastMarkAppender.h"
#include "HeapHelperPool.h"
#include "HeapInlines.h"
#include "HelperThreadPool.h"
#include "JSArrayInlines.h"
#include "JSCInlines.h"
#include "JSLock.h"
#include "MarkedSpace.h"
#include "ObjectConstructor.h"
#include "ReleaseHeapAccessScope.h"
#include "RememberedSlot.h"
#include "SimpleMarkingConstraint.h"
#include "VM.h"
#include "Weak.h"
#include "WeakInlines.h"
#include <optional>
#include <wtf/DataLog.h>
#include <wtf/MonotonicTime.h>
#include <wtf/MathExtras.h>
#include <wtf/Noncopyable.h>
#include <wtf/ParallelHelperPool.h>
#include <wtf/text/AtomString.h>
#include <wtf/text/ExternalStringImpl.h>
#include <wtf/text/MakeString.h>
#include <wtf/threads/BinarySemaphore.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

std::span<const NativeTest> collectorTests();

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
    Heap& heap() { return m_vm->heap; }
    JSGlobalObject* createRealm() { return JSGlobalObject::create(*m_vm, JSGlobalObject::createStructure(*m_vm, jsNull())); }

private:
    RefPtr<VM> m_vm;
    std::optional<JSLockHolder> m_lock;
};

} // anonymous namespace

enum class CollectorPause : uint8_t { Short, Unlimited, AsInProgramCollectingContinuously };

template<void (*body)(), CollectorPause pause>
static void runInProcessWithCompiledCodeOptions()
{
    ASCIILiteral name;
    for (const NativeTest& test : collectorTests()) {
        if (test.run == &runInProcessWithCompiledCodeOptions<body, pause>)
            name = test.name;
    }
    AOT_TEST_CHECK(!name.isNull());

    if (Options::useAOT()) {
        body();
        return;
    }

    ChildProcessLauncher launcher(String(programPath()), { });
    // The collector of compiled code has its helpers on heapHelperPool(), and no other has (collector/helpers/small-heap-starts-none).
    Vector<String> arguments { String(nativeSubcommandName), String(singleProcessFlag), String(name), "--useAOT=true"_s, "--numberOfGCMarkers=4"_s };
    if constexpr (pause == CollectorPause::Unlimited)
        arguments.appendList({ "--minimumGCPauseMS=10000"_str, "--gcPauseScale=10000"_str });
    else if constexpr (pause == CollectorPause::Short)
        arguments.appendList({ "--minimumGCPauseMS=0"_str, "--gcPauseScale=0"_str });
    else {
        arguments.appendList({ "--collectContinuously=true"_str, "--collectContinuouslyPeriodMS=20"_str, "--useGenerationalGC=false"_str, "--useStochasticMutatorScheduler=true"_str });
    }
    ChildProcessResult result = launcher.run(arguments.span());
    if (!result.exitedWith(0)) {
        dataLogLn(result.output);
        dataLogLn("The process with the options of compiled code ", result.description());
        failNativeTest(__FILE__, __LINE__, name.characters());
    }
}

static size_t sizeClassOf(size_t size)
{
    return MarkedSpace::s_sizeClassForSizeStep[MarkedSpace::sizeClassToIndex(size)];
}

static size_t sizeBetweenPowersOfTwo(size_t lowerPower)
{
    for (size_t size = lowerPower + MarkedSpace::sizeStep; size < 2 * lowerPower; size += MarkedSpace::sizeStep) {
        if (sizeClassOf(size) == size && size != sizeClassOf(lowerPower) && size != sizeClassOf(2 * lowerPower))
            return size;
    }
    return 0;
}

static HeapCell* allocateAuxiliary(TestVM& test, size_t size)
{
    return static_cast<HeapCell*>(test.heap().auxiliarySpace.allocate(test.vm(), size, nullptr, AllocationFailureMode::Assert));
}

static void checkFirstCellsOfSizeClassAreBorrowed()
{
    TestVM test;
    size_t size = sizeBetweenPowersOfTwo(1024);
    AOT_TEST_CHECK(size);
    size_t largerSize = sizeClassOf(2048);

    unsigned numberOfBorrowedCells = 0;
    HeapCell* cell = allocateAuxiliary(test, size);
    for (; cell->cellSize() == largerSize; cell = allocateAuxiliary(test, size))
        ++numberOfBorrowedCells;
    AOT_TEST_CHECK(numberOfBorrowedCells == 4 * KB / size);
    AOT_TEST_CHECK(cell->cellSize() == size);
    for (unsigned count = 0; count < 100; ++count)
        AOT_TEST_CHECK(allocateAuxiliary(test, size)->cellSize() == size);
}

static void checkAtMostSixteenCellsAreBorrowed()
{
    TestVM test;
    size_t size = sizeBetweenPowersOfTwo(128);
    AOT_TEST_CHECK(size);
    size_t largerSize = sizeClassOf(256);

    for (unsigned count = 0; count < 16; ++count)
        AOT_TEST_CHECK(allocateAuxiliary(test, size)->cellSize() == largerSize);
    AOT_TEST_CHECK(allocateAuxiliary(test, size)->cellSize() == size);
}

static void checkPowersOfTwoAndLargeCellsAreNotBorrowed()
{
    TestVM test;
    for (size_t size : { 64, 256, 1024, 2048 })
        AOT_TEST_CHECK(allocateAuxiliary(test, size)->cellSize() == sizeClassOf(size));
    size_t large = sizeBetweenPowersOfTwo(2048);
    AOT_TEST_CHECK(large && allocateAuxiliary(test, large)->cellSize() == large);
}

static void checkBorrowedCellSurvivesCollection()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();

    unsigned inlineCapacity = 0;
    for (unsigned candidate = 17; candidate < 32 && !inlineCapacity; ++candidate) {
        size_t size = JSFinalObject::allocationSize(candidate);
        if (sizeClassOf(size) == size && size != sizeClassOf(128) && size != sizeClassOf(256) && size < 256)
            inlineCapacity = candidate;
    }
    AOT_TEST_CHECK(inlineCapacity);

    Structure* structure = JSFinalObject::createStructure(vm, realm, realm->objectPrototype(), inlineCapacity);
    JSFinalObject* object = JSFinalObject::create(vm, structure);
    if (object->cellSize() != sizeClassOf(256))
        return;
    JSObject* value = constructEmptyObject(realm);
    object->putDirect(vm, Identifier::fromString(vm, "value"_s), value);
    Weak<JSObject> weakValue(value);
    value = nullptr;

    vm.heap.collectSync(CollectionScope::Full);
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(weakValue.get() && object->getDirect(vm, Identifier::fromString(vm, "value"_s)) == JSValue(weakValue.get()));
    ensureStillAliveHere(object);
}

static void testNothingIsBorrowedWithoutCompiledCode()
{
    if (Options::useAOT())
        return;
    TestVM test;
    for (size_t lowerPower : { 128, 512, 1024 }) {
        size_t size = sizeBetweenPowersOfTwo(lowerPower);
        if (size)
            AOT_TEST_CHECK(allocateAuxiliary(test, size)->cellSize() == size);
    }
}

static void checkSmallHeapStartsNoHelper()
{
    AOT_TEST_CHECK(!heapHelperPool().numberOfThreads());
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    test.heap().collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(heapHelperPool().numberOfThreads() == 1);

    JSObject* holder = constructEmptyObject(realm);
    for (unsigned index = 0; index < 10; ++index)
        holder->putDirectIndex(realm, index, constructEmptyObject(realm));
    test.heap().collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(!test.heap().didSkipMarkingInLastCollection());
    AOT_TEST_CHECK(!test.heap().collector().hasStartedHelpers());
    AOT_TEST_CHECK(heapHelperPool().numberOfThreads() == 1);
    ensureStillAliveHere(holder);
}

static void checkWideHeapStartsHelpers()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    constexpr unsigned length = 200000;
    JSArray* array = JSArray::tryCreate(vm, realm->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), length);
    AOT_TEST_CHECK(array);
    for (unsigned index = 0; index < length; ++index)
        array->putDirectIndex(realm, index, constructEmptyObject(realm));
    vm.heap.collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(vm.heap.collector().hasStartedHelpers());
    for (unsigned index = 0; index < length; index += 997)
        AOT_TEST_CHECK(array->getDirectIndex(realm, index).isObject());
    ensureStillAliveHere(array);
}

static void checkCollectorThreadMarksWithoutHelpers()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    constexpr unsigned length = 100000;
    JSArray* array = JSArray::tryCreate(vm, realm->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), length);
    AOT_TEST_CHECK(array);
    for (unsigned index = 0; index < length; ++index)
        array->putDirectIndex(realm, index, constructEmptyObject(realm));

    unsigned numberOfConcurrentCollections = 0;
    vm.heap.collector().willCollectWithoutHelpers();
    for (unsigned count = 0; count < 20; ++count) {
        vm.heap.collectNow(Async, CollectionScope::Full);
        if (vm.heap.objectSpace().isMarking())
            ++numberOfConcurrentCollections;
        MonotonicTime deadline = MonotonicTime::now() + 10_s;
        while (vm.heap.objectSpace().isMarking() && MonotonicTime::now() < deadline) {
            {
                ReleaseHeapAccessScope releaseAccess(vm.heap);
            }
            sleep(1_ms);
            vm.heap.stopIfNecessary();
        }
        AOT_TEST_CHECK(!vm.heap.objectSpace().isMarking());
    }
    vm.heap.collector().didCollectWithoutHelpers();
    AOT_TEST_CHECK(numberOfConcurrentCollections);
    ensureStillAliveHere(array);
}

static void checkCollectorThreadMarksBesideRunningMutatorWithoutHelpers()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    constexpr unsigned length = 1000;
    JSArray* array = JSArray::tryCreate(vm, realm->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), length);
    AOT_TEST_CHECK(array);
    for (unsigned index = 0; index < length; ++index)
        array->putDirectIndex(realm, index, constructEmptyObject(realm));

    static bool staysInEpilogue;
    vm.heap.addGCCompletionCallback(GCCompletionCallback([](JSContextGroupRef, void*) {
        if (std::exchange(staysInEpilogue, false))
            sleep(Seconds::fromMilliseconds(2 * Options::collectContinuouslyPeriodMS()));
    }));

    vm.heap.collector().willCollectWithoutHelpers();
    for (unsigned round = 0; round < 8; ++round) {
        staysInEpilogue = true;
        vm.heap.collectNow(Sync, CollectionScope::Full);
        AOT_TEST_CHECK(!staysInEpilogue && !vm.heap.collector().hasStartedHelpers());
        sleep(2_ms);
    }
    vm.heap.collector().didCollectWithoutHelpers();

    for (unsigned index = 0; index < length; index += 97)
        AOT_TEST_CHECK(array->getDirectIndex(realm, index).isObject());
    ensureStillAliveHere(array);
}

static void testHelpersStartEagerlyWithoutCompiledCode()
{
    if (Options::useAOT())
        return;
    unsigned numberOfHelpers = Options::numberOfGCMarkers() - 1;
    std::atomic<unsigned> demandWhileMarking { 0 };
    TestVM test;
    test.createRealm();
    test.heap().addMarkingConstraint(makeUnique<SimpleMarkingConstraint>(
        "Hd"_s, "Helper Demand of a Test"_s,
        MarkingConstraintExecutorPair([](AbstractSlotVisitor&) { }, [&](SlotVisitor&) {
            // The greatest: helpers that left the collection in a concurrent phase come back with the next work, which can be behind this.
            demandWhileMarking = std::max(demandWhileMarking.load(), HelperThreadPool::singleton().statistics().classes[static_cast<unsigned>(HelperThreadClass::GC)].demand);
        }),
        ConstraintVolatility::GreyedByExecution,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Sequential));
    test.heap().collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(test.heap().collector().hasStartedHelpers());
    AOT_TEST_CHECK(demandWhileMarking >= numberOfHelpers);
}

static void checkEdenCollectionWithEmptyEdenSkipsMarking()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    JSObject* kept = constructEmptyObject(realm);
    Weak<JSObject> weakKept(kept);

    vm.heap.collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(!vm.heap.didSkipMarkingInLastCollection());
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(vm.heap.didSkipMarkingInLastCollection() && vm.heap.lastCollectionScope() == CollectionScope::Eden);
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(vm.heap.didSkipMarkingInLastCollection());
    AOT_TEST_CHECK(weakKept.get() == kept);
    ensureStillAliveHere(kept);
}

static void checkAllocationEndsTheSkips()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();

    vm.heap.collectSync(CollectionScope::Full);
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(vm.heap.didSkipMarkingInLastCollection());

    JSObject* holder = constructEmptyObject(realm);
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(!vm.heap.didSkipMarkingInLastCollection());

    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(vm.heap.didSkipMarkingInLastCollection());

    JSObject* young = constructEmptyObject(realm);
    holder->putDirect(vm, Identifier::fromString(vm, "young"_s), young);
    Weak<JSObject> weakYoung(young);
    young = nullptr;
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(!vm.heap.didSkipMarkingInLastCollection() && weakYoung.get());
    AOT_TEST_CHECK(holder->getDirect(vm, Identifier::fromString(vm, "young"_s)) == JSValue(weakYoung.get()));

    AOT_TEST_CHECK(JSArray::tryCreate(vm, realm->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 1000000));
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(!vm.heap.didSkipMarkingInLastCollection());
    ensureStillAliveHere(holder);
}

static void checkFullCollectionIsNeverSkipped()
{
    TestVM test;
    test.createRealm();
    VM& vm = test.vm();
    vm.heap.collectSync(CollectionScope::Full);
    vm.heap.collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(!vm.heap.didSkipMarkingInLastCollection());
}

NEVER_INLINE static void storeOldObjectIntoOldObject(VM& vm, JSGlobalObject* realm, Weak<JSObject>& weakTarget, JSObject* holder)
{
    JSObject* target = constructEmptyObject(realm);
    JSObject* firstHolder = constructEmptyObject(realm);
    firstHolder->putDirect(vm, Identifier::fromString(vm, "target"_s), target);
    weakTarget = Weak<JSObject>(target);
    vm.heap.collectSync(CollectionScope::Full);
    holder->putDirect(vm, Identifier::fromString(vm, "target"_s), target);
    ensureStillAliveHere(firstHolder);
}

static void checkStoreBeforeSkippedCollectionIsSeenLater()
{
    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();
    JSObject* holder = constructEmptyObject(realm);
    holder->putDirect(vm, Identifier::fromString(vm, "target"_s), jsNull());
    Weak<JSObject> weakTarget;
    storeOldObjectIntoOldObject(vm, realm, weakTarget, holder);

    vm.heap.collectSync(CollectionScope::Eden);
    vm.heap.collectSync(CollectionScope::Eden);
    vm.heap.collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(weakTarget.get() && holder->getDirect(vm, Identifier::fromString(vm, "target"_s)) == JSValue(weakTarget.get()));
    ensureStillAliveHere(holder);
}

static void testNoCollectionIsSkippedWithoutCompiledCode()
{
    if (Options::useAOT())
        return;
    TestVM test;
    test.createRealm();
    VM& vm = test.vm();
    vm.heap.collectSync(CollectionScope::Full);
    vm.heap.collectSync(CollectionScope::Eden);
    AOT_TEST_CHECK(!vm.heap.didSkipMarkingInLastCollection());
}

namespace {

struct TableOfRoots {
    using Slot = RememberedSlot<JSCell*>;
    static constexpr unsigned regionShift = 10;
    static constexpr size_t numberOfSlots = 20000;

    TableOfRoots()
        : slots(numberOfSlots, [](size_t) { return Slot { }; })
        , writtenRegions(asByteSpan(std::span<const Slot>(slots.span())), regionShift)
    {
        test.vm().heap.addMarkingConstraint(makeUnique<SimpleMarkingConstraint>(
            "Tr"_s, "Table of Roots of a Test"_s,
            MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
                visitRoots(visitor);
            })),
            ConstraintVolatility::GreyedByExecution,
            ConstraintConcurrency::Concurrent,
            ConstraintParallelism::Sequential));
    }

    template<typename Appender>
    void visitRegion(Appender& appender, size_t begin, size_t end)
    {
        RememberedSlotSet::forEachEntryInRegion(slots.mutableSpan(), begin, end, [&](Slot& slot) {
            if (JSCell* cell = slot.get())
                appender.appendUnbarriered(cell);
        });
    }

    template<typename Visitor>
    void visitRoots(Visitor& visitor)
    {
        bool isDeferred = writtenRegions.tryDeferFullVisit(visitor, [](SlotVisitor& visitor, void* owner, size_t begin, size_t end) {
            auto& table = *static_cast<TableOfRoots*>(owner);
            table.numberOfDeferredVisits.fetch_add(1);
            appendRoots(visitor, [&](auto& appender) ALWAYS_INLINE_LAMBDA {
                table.visitRegion(appender, begin, end);
            });
        }, this);
        if constexpr (std::is_same_v<Visitor, SlotVisitor>) {
            if (isDeferred) {
                ++numberOfDeferrals;
                stackSizeAfterDeferral = visitor.collectorMarkStack().size();
                if (cellToStoreAfterDeferral)
                    slots[0].set(writtenRegions, std::exchange(cellToStoreAfterDeferral, nullptr));
            }
        }
        if (isDeferred)
            return;
        appendRoots(visitor, [&](auto& appender) ALWAYS_INLINE_LAMBDA {
            writtenRegions.forEachRegionToVisit(visitor, [&](size_t begin, size_t end) ALWAYS_INLINE_LAMBDA {
                visitRegion(appender, begin, end);
            });
        });
    }

    NEVER_INLINE void fill(JSGlobalObject* realm)
    {
        DeferGCForAWhile deferGC(realm->vm());
        for (Slot& slot : slots) {
            JSObject* object = constructEmptyObject(realm);
            object->putDirectIndex(realm, 0, constructEmptyObject(realm));
            slot.set(writtenRegions, object);
        }
    }

    void checkEverythingIsMarked(JSGlobalObject* realm)
    {
        for (Slot& slot : slots) {
            AOT_TEST_CHECK(test.heap().isMarked(slot.get()));
            JSValue element = asObject(slot.get())->getDirectIndex(realm, 0);
            AOT_TEST_CHECK(element.isObject() && test.heap().isMarked(element.asCell()));
        }
    }

    Vector<Slot> slots;
    RememberedSlotSet writtenRegions;
    std::atomic<unsigned> numberOfDeferredVisits { 0 };
    unsigned numberOfDeferrals { 0 };
    size_t stackSizeAfterDeferral { 0 };
    JSCell* cellToStoreAfterDeferral { nullptr };
    TestVM test;
};

} // anonymous namespace

static void checkFullCollectionDefersRegionsOfRoots()
{
    auto table = makeUniqueWithoutFastMallocCheck<TableOfRoots>();
    JSGlobalObject* realm = table->test.createRealm();
    table->fill(realm);
    table->numberOfDeferrals = 0;
    table->numberOfDeferredVisits = 0;

    table->test.heap().collectSync(CollectionScope::Full);

    constexpr size_t bytesPerDeferredRegion = 4096;
    AOT_TEST_CHECK(table->numberOfDeferrals == 1);
    AOT_TEST_CHECK(table->numberOfDeferredVisits == (TableOfRoots::numberOfSlots * sizeof(TableOfRoots::Slot) + bytesPerDeferredRegion - 1) / bytesPerDeferredRegion);
    AOT_TEST_CHECK(table->stackSizeAfterDeferral < TableOfRoots::numberOfSlots / 4);
    table->checkEverythingIsMarked(realm);
}

static void checkEdenCollectionDefersNothing()
{
    auto table = makeUniqueWithoutFastMallocCheck<TableOfRoots>();
    JSGlobalObject* realm = table->test.createRealm();
    table->test.heap().collectSync(CollectionScope::Full);
    table->fill(realm);
    table->numberOfDeferrals = 0;
    table->numberOfDeferredVisits = 0;

    table->test.heap().collectSync(CollectionScope::Eden);

    AOT_TEST_CHECK(table->test.heap().lastCollectionScope() == CollectionScope::Eden);
    AOT_TEST_CHECK(!table->numberOfDeferrals);
    AOT_TEST_CHECK(!table->numberOfDeferredVisits);
    table->checkEverythingIsMarked(realm);
}

static NEVER_INLINE void prepareCellToStoreAfterDeferral(TableOfRoots& table, JSGlobalObject* realm)
{
    JSObject* object = constructEmptyObject(realm);
    object->putDirectIndex(realm, 0, constructEmptyObject(realm));
    table.cellToStoreAfterDeferral = object;
}

static void checkStoreAfterDeferralIsSeen()
{
    auto table = makeUniqueWithoutFastMallocCheck<TableOfRoots>();
    JSGlobalObject* realm = table->test.createRealm();
    table->fill(realm);
    prepareCellToStoreAfterDeferral(*table, realm);
    JSCell* replaced = table->slots[0].get();

    table->test.heap().collectSync(CollectionScope::Full);

    AOT_TEST_CHECK(!table->cellToStoreAfterDeferral);
    AOT_TEST_CHECK(table->slots[0].get() != replaced);
    table->checkEverythingIsMarked(realm);
}

static void testNothingIsDeferredWithoutCompiledCode()
{
    AOT_TEST_CHECK(!Options::useAOT());
    auto table = makeUniqueWithoutFastMallocCheck<TableOfRoots>();
    JSGlobalObject* realm = table->test.createRealm();
    table->fill(realm);
    table->numberOfDeferrals = 0;

    table->test.heap().collectSync(CollectionScope::Full);

    AOT_TEST_CHECK(!table->numberOfDeferrals);
    AOT_TEST_CHECK(!table->numberOfDeferredVisits);
    table->checkEverythingIsMarked(realm);
}

static WTF::Vector<Identifier> namesOfChain(VM& vm)
{
    return WTF::Vector<Identifier>(6, [&](size_t index) {
        return Identifier::fromString(vm, makeString("chained"_s, index));
    });
}

static Structure* addNames(VM& vm, Structure* structure, std::span<const Identifier> names)
{
    PropertyOffset offset;
    for (auto& name : names)
        structure = Structure::addPropertyTransition(vm, structure, name, 0, offset);
    return structure;
}

static void checkFullCollectionDropsTransitionChain()
{
    TestVM test;
    VM& vm = test.vm();
    Structure* empty = test.createRealm()->objectStructureForObjectConstructor();
    WTF::Vector<Identifier> names = namesOfChain(vm);
    JSObject* object = constructEmptyObject(vm, empty);
    for (auto& name : names)
        object->putDirect(vm, name, jsNumber(1));
    Structure* last = object->structure();
    AOT_TEST_CHECK(last->previousID() && !last->isPinnedPropertyTable());

    test.heap().collectNow(Sync, CollectionScope::Full);
    AOT_TEST_CHECK(!last->previousID() && last->isPinnedPropertyTable());
    AOT_TEST_CHECK(last->transitionKind() == TransitionKind::PropertyAddition && last->transitionPropertyName() == names.last().impl());

    test.heap().collectNow(Sync, CollectionScope::Full);
    Structure* previous = addNames(vm, empty, names.span().first(5));
    AOT_TEST_CHECK(addNames(vm, previous, names.span().last(1)) == last);
    AOT_TEST_CHECK(last->isCacheableTransitionFrom(previous) && last->previousID() == previous);
    test.heap().collectNow(Sync, CollectionScope::Full);
    AOT_TEST_CHECK(last->previousID() == previous);
    ensureStillAliveHere(object);
}

#if ASSERT_ENABLED
NEVER_INLINE static void collectWithStackWord(VM& vm, uint64_t word)
{
    volatile uint64_t held = word;
    vm.heap.collectSync(CollectionScope::Full);
    AOT_TEST_CHECK(held == word);
}

static void checkMisalignedHeaderIsSkipped()
{
    TestVM test;
    VM& vm = test.vm();
    uint64_t typeAndState = static_cast<uint64_t>(frameCellState) << 8 * JSCell::cellStateOffset() | static_cast<uint64_t>(CompiledObjectType) << 8 * JSCell::typeInfoTypeOffset();
    collectWithStackWord(vm, typeAndState | (StructureID::encode(vm.structureStructure.get()).bits() + MarkedBlock::atomSize / 2));
}
#endif

static void testTransitionChainStaysWithoutCompiledCode()
{
    if (Options::useAOT())
        return;
    TestVM test;
    VM& vm = test.vm();
    JSObject* object = constructEmptyObject(vm, test.createRealm()->objectStructureForObjectConstructor());
    for (auto& name : namesOfChain(vm))
        object->putDirect(vm, name, jsNumber(1));
    test.heap().collectNow(Sync, CollectionScope::Full);
    AOT_TEST_CHECK(object->structure()->previousID() && !object->structure()->isPinnedPropertyTable() && !object->structure()->materializedPropertyTable());
}

namespace {

struct ExternalStringReleases {
    std::atomic<unsigned> total { 0 };
    std::atomic<unsigned> onMarkingHelpers { 0 };
    std::atomic<unsigned> onCollectorThread { 0 };
};

} // anonymous namespace

static void didReleaseExternalString(void* context, void*, unsigned)
{
    auto& releases = *static_cast<ExternalStringReleases*>(context);
    ++releases.total;
    GCThreadType thread = Thread::currentSingleton().gcThreadType();
    if (thread == GCThreadType::Helper)
        ++releases.onMarkingHelpers;
    else if (thread == GCThreadType::Main)
        ++releases.onCollectorThread;
}

// Atomizes a new JSString of the string. True if the JSString has the atom now: then JSString::swapToAtomString() left the
// string with the heap.
static bool retainInHeap(VM& vm, JSGlobalObject* realm, const AtomString& atom, RefPtr<StringImpl>&& impl)
{
    JSString* string = jsString(vm, WTF::move(impl));
    string->toIdentifier(realm);
    return string->getValueImpl() == atom.impl();
}

// Heap::destroyRetainedStringsInParallel() shares the strings that the heap retained among the marking helpers. The free
// function of an external string is the embedder's and is not written for several threads at once, so only the thread that
// conducts the collection runs it.
static void checkConductorReleasesRetainedExternalStrings(GCConductor conductor)
{
    // Many times the 256 strings that a marker takes at once: a helper that released such strings would get some before the
    // conductor has them all.
    static constexpr unsigned count = 64 * 256;
    // Longer than a pointer, or StringImpl::createSubstringSharingImpl() would copy the characters of the substring.
    auto characters = "the characters of an external string"_span8;

    // Declared before the VM, which releases what it still retains when it ends.
    ExternalStringReleases externalStrings;
    ExternalStringReleases basesOfSubstrings;
    BinarySemaphore markingHasBegun;

    TestVM test;
    JSGlobalObject* realm = test.createRealm();
    VM& vm = test.vm();

    // With the options of compiled code the helpers start for a wide heap alone (collector/helpers/wide-heap-starts-them).
    constexpr unsigned length = 200000;
    JSArray* array = JSArray::tryCreate(vm, realm->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), length);
    AOT_TEST_CHECK(array);
    for (unsigned index = 0; index < length; ++index)
        array->putDirectIndex(realm, index, constructEmptyObject(realm));

    // The atoms exist first, so that the test can compare with them. An external string or a substring never becomes the
    // atom, so the heap retains it either way.
    AtomString atom { characters };
    AtomString substringAtom { characters.subspan(1) };

    unsigned retained = 0;
    {
        // A collection in here would release the first strings before the one that is asked for below.
        DeferGCForAWhile deferGC(vm);
        for (unsigned i = 0; i < count; ++i) {
            retained += retainInHeap(vm, realm, atom, ExternalStringImpl::create(characters, &externalStrings, didReleaseExternalString));

            // A substring can hold the last reference to an external string.
            Ref<StringImpl> base = ExternalStringImpl::create(characters, &basesOfSubstrings, didReleaseExternalString);
            retained += retainInHeap(vm, realm, substringAtom, StringImpl::createSubstringSharingImpl(base.get(), 1, base->length() - 1));
        }
    }
    AOT_TEST_CHECK(retained == 2 * count);
    AOT_TEST_CHECK(!externalStrings.total && !basesOfSubstrings.total);

    if (conductor == GCConductor::Mutator)
        vm.heap.collectNow(Sync, CollectionScope::Full);
    else {
        vm.heap.addMarkingConstraint(makeUnique<SimpleMarkingConstraint>(
            "Mb"_s, "Marking Has Begun for a Test"_s,
            MarkingConstraintExecutorPair([](AbstractSlotVisitor&) { }, [&](SlotVisitor&) {
                markingHasBegun.signal();
            }),
            ConstraintVolatility::GreyedByExecution,
            ConstraintConcurrency::Concurrent,
            ConstraintParallelism::Sequential));
        // The mutator that asks would conduct at its next poll. It gives up its access to the heap instead, so the collector
        // thread conducts. With no limit on the pause that thread keeps a mutator without access stopped until the collection
        // has ended: taking access again, once marking has begun, waits for that.
        vm.heap.collectAsync(CollectionScope::Full);
        ReleaseHeapAccessScope releaseAccess(vm.heap);
        AOT_TEST_CHECK(markingHasBegun.waitFor(10_s));
    }

    AOT_TEST_CHECK(vm.heap.collector().hasStartedHelpers());
    for (ExternalStringReleases* releases : { &externalStrings, &basesOfSubstrings }) {
        AOT_TEST_CHECK(releases->total);
        AOT_TEST_CHECK(!releases->onMarkingHelpers);
        AOT_TEST_CHECK(releases->onCollectorThread == (conductor == GCConductor::Collector ? releases->total.load() : 0));
    }
    ensureStillAliveHere(array);
}

static void checkMutatorReleasesRetainedExternalStrings()
{
    checkConductorReleasesRetainedExternalStrings(GCConductor::Mutator);
}

static void checkCollectorThreadReleasesRetainedExternalStrings()
{
    checkConductorReleasesRetainedExternalStrings(GCConductor::Collector);
}

template<void (*body)()>
static constexpr void (*withCompiledCodeOptions)() = runInProcessWithCompiledCodeOptions<body, CollectorPause::Unlimited>;

template<void (*body)()>
static constexpr void (*withConcurrentMarking)() = runInProcessWithCompiledCodeOptions<body, CollectorPause::Short>;

template<void (*body)()>
static constexpr void (*withCompiledCodeOptionsCollectingContinuously)() = runInProcessWithCompiledCodeOptions<body, CollectorPause::AsInProgramCollectingContinuously>;

std::span<const NativeTest> collectorTests()
{
    static constexpr NativeTest tests[] = {
        { "collector/larger-cells/first-cells-are-borrowed"_s, withCompiledCodeOptions<checkFirstCellsOfSizeClassAreBorrowed> },
        { "collector/larger-cells/at-most-sixteen"_s, withCompiledCodeOptions<checkAtMostSixteenCellsAreBorrowed> },
        { "collector/larger-cells/powers-of-two-and-large-cells-are-not"_s, withCompiledCodeOptions<checkPowersOfTwoAndLargeCellsAreNotBorrowed> },
        { "collector/larger-cells/survives-collection"_s, withCompiledCodeOptions<checkBorrowedCellSurvivesCollection> },
        { "collector/larger-cells/off-without-compiled-code"_s, testNothingIsBorrowedWithoutCompiledCode },
        { "collector/helpers/small-heap-starts-none"_s, withCompiledCodeOptions<checkSmallHeapStartsNoHelper> },
        { "collector/helpers/wide-heap-starts-them"_s, withCompiledCodeOptions<checkWideHeapStartsHelpers> },
        { "collector/helpers/collector-thread-marks-without-them"_s, withConcurrentMarking<checkCollectorThreadMarksWithoutHelpers> },
        { "collector/helpers/eager-without-compiled-code"_s, testHelpersStartEagerlyWithoutCompiledCode },
        { "collector/helpers/collector-thread-marks-beside-a-running-mutator-without-them"_s, withCompiledCodeOptionsCollectingContinuously<checkCollectorThreadMarksBesideRunningMutatorWithoutHelpers> },
        { "collector/roots/full-collection-defers-regions"_s, withCompiledCodeOptions<checkFullCollectionDefersRegionsOfRoots> },
        { "collector/roots/store-after-deferral-is-seen"_s, withCompiledCodeOptions<checkStoreAfterDeferralIsSeen> },
        { "collector/roots/eden-collection-defers-nothing"_s, withCompiledCodeOptions<checkEdenCollectionDefersNothing> },
        { "collector/roots/nothing-deferred-without-compiled-code"_s, testNothingIsDeferredWithoutCompiledCode },
        { "collector/empty-eden/skips-marking"_s, withCompiledCodeOptions<checkEdenCollectionWithEmptyEdenSkipsMarking> },
        { "collector/empty-eden/allocation-ends-the-skips"_s, withCompiledCodeOptions<checkAllocationEndsTheSkips> },
        { "collector/empty-eden/full-collection-is-never-skipped"_s, withCompiledCodeOptions<checkFullCollectionIsNeverSkipped> },
        { "collector/empty-eden/store-before-a-skip-is-seen-later"_s, withCompiledCodeOptions<checkStoreBeforeSkippedCollectionIsSeenLater> },
        { "collector/empty-eden/off-without-compiled-code"_s, testNoCollectionIsSkippedWithoutCompiledCode },
        { "collector/structures/full-collection-drops-transition-chain"_s, withCompiledCodeOptions<checkFullCollectionDropsTransitionChain> },
        { "collector/structures/chain-stays-without-compiled-code"_s, testTransitionChainStaysWithoutCompiledCode },
        { "collector/retained-strings/a-conducting-mutator-releases-the-external-ones"_s, withCompiledCodeOptions<checkMutatorReleasesRetainedExternalStrings> },
        { "collector/retained-strings/a-conducting-collector-thread-releases-the-external-ones"_s, withCompiledCodeOptions<checkCollectorThreadReleasesRetainedExternalStrings> },
#if ASSERT_ENABLED
        { "collector/stack/misaligned-header-is-skipped"_s, withCompiledCodeOptions<checkMisalignedHeaderIsSkipped> },
#endif
    };
    return tests;
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
