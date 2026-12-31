/*
 *  Copyright (C) 2003-2026 Apple Inc. All rights reserved.
 *  Copyright (C) 2007 Eric Seidel <eric@webkit.org>
 *  Copyright (C) 2026 Igalia S.L.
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

#include "config.h"
#include "Heap.h"

#include "JSCJSValueInlines.h"

#include "AOTRemovableFeature.h"
#include "BaselineJITCode.h"
#include "BuiltinExecutables.h"
#include "ButterflyInlines.h"
#include "CachedTypes.h"
#include "CagedAlignedMemoryAllocator.h"
#include "CodeBlock.h"
#include "CodeBlockSetInlines.h"
#include "CollectingScope.h"
#include "CompleteSubspaceInlines.h"
#include "CollectorInlines.h"
#include "ConservativeRoots.h"
#include "Debugger.h"
#include "DeferGCInlines.h"
#include "EdenGCActivityCallback.h"
#include "EvalExecutable.h"
#include "Exception.h"
#include "FastMallocAlignedMemoryAllocator.h"
#include "FullGCActivityCallback.h"
#include "FunctionExecutableInlines.h"
#include "GCActivityCallback.h"
#include "GCIncomingRefCountedInlines.h"
#include "GCIncomingRefCountedSetInlines.h"
#include "GCSegmentedArrayInlines.h"
#include "GCTypeMap.h"
#include "GigacageAlignedMemoryAllocator.h"
#include "HasOwnPropertyCache.h"
#include "HeapIterationScope.h"
#include "HeapProfiler.h"
#include "HeapSnapshot.h"
#include "JSCJSValueInlines.h"
#include "HeapSubspaceTypes.h"
#include "HeapVerifier.h"
#include "IncrementalSweeper.h"
#include "Interpreter.h"
#include "IsoCellSetInlines.h"
#include "IsoInlinedHeapCellTypeInlines.h"
#include "JITStubRoutineSet.h"
#include "JITWorklistInlines.h"
#include "JSAsyncFunctionGenerator.h"
#include "JSAsyncGenerator.h"
#include "JSFinalizationRegistry.h"
#include "JSFunctionInlines.h"
#include "JSFunctionWithFields.h"
#include "JSGenerator.h"
#include "JSIterator.h"
#include "JSMicrotaskDispatcher.h"
#include "JSModuleEnvironment.h"
#include "JSModuleLoader.h"
#include "JSModuleRecord.h"
#include "JSObjectInlines.h"
#include "JSONCache.h"
#include "JSPromiseCombinatorsContext.h"
#include "JSPromiseCombinatorsGlobalContext.h"
#include "JSPromiseReaction.h"
#include "JSRawJSONObject.h"
#include "JSRemoteFunction.h"
#include "JSSentinel.h"
#include "JSVirtualMachineInternal.h"
#include "JSWeakMap.h"
#include "JSWeakObjectRef.h"
#include "JSWeakSet.h"
#if ENABLE(WEBASSEMBLY)
#include "JSWebAssemblySuspendingWrapper.h"
#endif
#include "MachineStackMarker.h"
#include "MarkStackMergingConstraint.h"
#include "MarkedBlockCage.h"
#include "MarkedSpaceInlines.h"
#include "MarkingConstraintSet.h"
#include "MegamorphicCache.h"
#include "ModuleLoadingContext.h"
#include "ModuleProgramExecutable.h"
#include "ModuleRegistryEntry.h"
#include "NumberObject.h"
#include "PinballCompletion.h"
#include "PreventCollectionScope.h"
#include "ProgramExecutable.h"
#include "ProxyObject.h"
#include "SamplingProfiler.h"
#include "ShadowChicken.h"
#include "SimpleMarkingConstraint.h"
#include "StopIfNecessaryTimer.h"
#include "StoredCellLog.h"
#include "StringSplitCache.h"
#include "StructureAlignedMemoryAllocator.h"
#include "StructureArrayStorageInlines.h"
#include "SubspaceInlines.h"
#include "SuperSampler.h"
#include "SweepingScope.h"
#include "SymbolTableInlines.h"
#include "TypeProfiler.h"
#include "TypeProfilerLog.h"
#include "UnlinkedEvalCodeBlock.h"
#include "VM.h"
#include "VMInlines.h"
#include "VerifierSlotVisitor.h"
#include "WasmCallee.h"
#include "WeakMapImplInlines.h"
#include "WeakSetInlines.h"
#include <algorithm>
#include <bmalloc/bmalloc.h>
#include <wtf/AvailableMemory.h>
#include <wtf/CryptographicallyRandomNumber.h>
#include <wtf/ListDump.h>
#include <wtf/MemoryFootprint.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/RAMSize.h>
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <wtf/SimpleStats.h>
#include <wtf/SpinBackoff.h>
#include <wtf/StringPrintStream.h>
#include <wtf/SystemTracing.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/Threading.h>
#include "InternalFieldTuple.h"

#if USE(BUN_JSC_ADDITIONS)
#include "JSFFICallback.h"
#include "JSFFIFunction.h"
#include "JSString.h"
#include <wtf/text/ExternalStringImpl.h>
#endif

#if ENABLE(AOT)
#include "AOTHeapHooks.h"
#endif

#if USE(FOUNDATION)
#include <wtf/spi/cocoa/objcSPI.h>
#endif

#ifdef JSC_GLIB_API_ENABLED
#include "JSCGLibWrapperObject.h"
#endif

namespace JSC {

namespace HeapInternal {
static constexpr bool verbose = false;
static constexpr bool verboseStop = false;
}

namespace {

size_t minHeapSize(HeapType heapType, size_t ramSize)
{
    switch (heapType) {
    case HeapType::Large:
        return static_cast<size_t>(std::min(
            static_cast<double>(Options::largeHeapSize()),
            ramSize * Options::smallHeapRAMFraction()));
    case HeapType::Medium:
        return Options::mediumHeapSize();
    case HeapType::Small:
        return Options::smallHeapSize();
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
}

size_t proportionalHeapSize(size_t heapSize, size_t ramSize)
{
    if (VM::isInMiniMode())
        return Options::miniVMHeapGrowthFactor() * heapSize;

    bool useNewHeapGrowthFactor = true;

    // Use new heuristic function for machines >= 16GB RAM.
    // https://www.mathway.com/en/Algebra?asciimath=2%20*%20e%5E(-1%20*%20x)%20%2B%201%20%3Dy
    size_t heapGrowthFunctionThresholdInBytes = static_cast<size_t>(Options::heapGrowthFunctionThresholdInMB()) * MB;
    if (ramSize < heapGrowthFunctionThresholdInBytes)
        useNewHeapGrowthFactor = false;

    // Disable it for Darwin Intel machine.
#if OS(DARWIN) && CPU(X86_64)
    useNewHeapGrowthFactor = false;
#endif

    if (useNewHeapGrowthFactor) {
        double x = static_cast<double>(std::min(heapSize, ramSize)) / ramSize;
        double ratio = Options::heapGrowthMaxIncrease() * std::exp(-(Options::heapGrowthSteepnessFactor() * x)) + 1;
        return ratio * heapSize;
    }

#if USE(MEMORY_FOOTPRINT_API)
    size_t memoryFootprint = WTF::memoryFootprint();
    if (memoryFootprint < ramSize * Options::smallHeapRAMFraction())
        return Options::smallHeapGrowthFactor() * heapSize;
    if (memoryFootprint < ramSize * Options::mediumHeapRAMFraction())
        return Options::mediumHeapGrowthFactor() * heapSize;
#else
    if (heapSize < ramSize * Options::smallHeapRAMFraction())
        return Options::smallHeapGrowthFactor() * heapSize;
    if (heapSize < ramSize * Options::mediumHeapRAMFraction())
        return Options::mediumHeapGrowthFactor() * heapSize;
#endif
    return Options::largeHeapGrowthFactor() * heapSize;
}

void recordType(TypeCountSet& set, JSCell* cell)
{
    auto typeName = "[unknown]"_s;
    const ClassInfo* info = cell->classInfo();
    if (info && info->className)
        typeName = info->className;
    set.add(typeName);
}

NODELETE constexpr bool measurePhaseTiming()
{
    return false;
}

HashMap<const char*, GCTypeMap<SimpleStats>>& timingStats()
{
    static NeverDestroyed<HashMap<const char*, GCTypeMap<SimpleStats>>> result;
    return result;
}

SimpleStats& timingStats(const char* name, CollectionScope scope)
{
    return timingStats().add(name, GCTypeMap<SimpleStats>()).iterator->value[scope];
}

class TimingScope {
public:
    TimingScope(std::optional<CollectionScope> scope, ASCIILiteral name)
        : m_scope(scope)
        , m_name(name)
    {
        if (measurePhaseTiming())
            m_before = MonotonicTime::now();
    }
    
    TimingScope(JSC::Heap& heap, ASCIILiteral name)
        : TimingScope(heap.collectionScope(), name)
    {
    }
    
    NODELETE void setScope(std::optional<CollectionScope> scope)
    {
        m_scope = scope;
    }
    
    NODELETE void setScope(JSC::Heap& heap)
    {
        setScope(heap.collectionScope());
    }
    
    ~TimingScope()
    {
        if (measurePhaseTiming()) {
            MonotonicTime after = MonotonicTime::now();
            Seconds timing = after - m_before;
            SimpleStats& stats = timingStats(m_name, *m_scope);
            stats.add(timing.milliseconds());
            dataLog("[GC:", *m_scope, "] ", m_name, " took: ", timing.milliseconds(), "ms (average ", stats.mean(), "ms).\n");
        }
    }
private:
    std::optional<CollectionScope> m_scope;
    MonotonicTime m_before;
    ASCIILiteral m_name;
};

} // anonymous namespace

#define INIT_SERVER_ISO_SUBSPACE(name, heapCellType, type) \
    , name ISO_SUBSPACE_INIT(*this, heapCellType, type)

#define INIT_SERVER_STRUCTURE_ISO_SUBSPACE(name, heapCellType, type) \
    , name(#name ""_s, *this, heapCellType, WTF::roundUpToMultipleOf<type::atomSize>(sizeof(type)), type::numberOfLowerTierPreciseCells, structureAllocator.get())

Heap::Heap(VM& vm, HeapType heapType)
    : m_heapType(heapType)
    , m_ramSize(Options::forceRAMSize() ? Options::forceRAMSize() : ramSize())
    , m_minBytesPerCycle(minHeapSize(m_heapType, m_ramSize))
    , m_maxEdenSize(m_minBytesPerCycle)
    , m_maxHeapSize(m_minBytesPerCycle)
    , m_objectSpace(this)
    , m_machineThreads(makeUnique<MachineThreads>())
    , m_localCollector(Options::useGlobalGC() ? nullptr : makeUnique<Collector>())
    , m_collector(m_localCollector ? m_localCollector.get() : &Collector::globalCollector())
    , m_mutatorSlotVisitor(makeUnique<SlotVisitor>(*m_collector, "M"_s))
    , m_mutatorMarkStack(makeUnique<MarkStackArray>())
    , m_strongSet(vm)
    , m_codeBlocks(makeUnique<CodeBlockSet>())
    , m_jitStubRoutines(makeUnique<JITStubRoutineSet>())
    // We seed with 10ms so that GCActivityCallback::didAllocate doesn't continuously
    // schedule the timer if we've never done a collection.
    , m_fullActivityCallback(FullGCActivityCallback::tryCreate(*this))
    , m_edenActivityCallback(EdenGCActivityCallback::tryCreate(*this))
    , m_sweeper(adoptRef(*new IncrementalSweeper(this)))
    , m_stopIfNecessaryTimer(adoptRef(*new StopIfNecessaryTimer(vm)))

    // HeapCellTypes
    , auxiliaryHeapCellType(CellAttributes(DoesNotNeedDestruction, HeapCell::Auxiliary))
    , immutableButterflyHeapCellType(CellAttributes(DoesNotNeedDestruction, HeapCell::JSCellWithIndexingHeader))
    , cellHeapCellType(CellAttributes(DoesNotNeedDestruction, HeapCell::JSCell))
    , destructibleCellHeapCellType(CellAttributes(NeedsDestruction, HeapCell::JSCell))
    , apiGlobalObjectHeapCellType(IsoHeapCellType::Args<JSAPIGlobalObject>())
    , callbackConstructorHeapCellType(IsoHeapCellType::Args<JSCallbackConstructor>())
    , callbackGlobalObjectHeapCellType(IsoHeapCellType::Args<JSCallbackObject<JSGlobalObject>>())
    , callbackObjectHeapCellType(IsoHeapCellType::Args<JSCallbackObject<JSNonFinalObject>>())
    , customGetterFunctionHeapCellType(IsoHeapCellType::Args<JSCustomGetterFunction>())
    , customSetterFunctionHeapCellType(IsoHeapCellType::Args<JSCustomSetterFunction>())
    , errorInstanceHeapCellType(IsoHeapCellType::Args<ErrorInstance>())
    , finalizationRegistryCellType(IsoHeapCellType::Args<JSFinalizationRegistry>())
    , globalLexicalEnvironmentHeapCellType(IsoHeapCellType::Args<JSGlobalLexicalEnvironment>())
    , globalObjectHeapCellType(IsoHeapCellType::Args<JSGlobalObject>())
    , injectedScriptHostSpaceHeapCellType(IsoHeapCellType::Args<Inspector::JSInjectedScriptHost>())
    , javaScriptCallFrameHeapCellType(IsoHeapCellType::Args<Inspector::JSJavaScriptCallFrame>())
    , jsModuleRecordHeapCellType(IsoHeapCellType::Args<JSModuleRecord>())
    , syntheticModuleRecordHeapCellType(IsoHeapCellType::Args<SyntheticModuleRecord>())
    , moduleNamespaceObjectHeapCellType(IsoHeapCellType::Args<JSModuleNamespaceObject>())
    , nativeStdFunctionHeapCellType(IsoHeapCellType::Args<JSNativeStdFunction>())
    , weakMapHeapCellType(IsoHeapCellType::Args<JSWeakMap>())
    , weakSetHeapCellType(IsoHeapCellType::Args<JSWeakSet>())
#if JSC_OBJC_API_ENABLED
    , apiWrapperObjectHeapCellType(IsoHeapCellType::Args<JSCallbackObject<JSAPIWrapperObject>>())
    , objCCallbackFunctionHeapCellType(IsoHeapCellType::Args<ObjCCallbackFunction>())
#endif
#ifdef JSC_GLIB_API_ENABLED
    , apiWrapperObjectHeapCellType(IsoHeapCellType::Args<JSCallbackObject<JSAPIWrapperObject>>())
    , callbackAPIWrapperGlobalObjectHeapCellType(IsoHeapCellType::Args<JSCallbackObject<JSAPIWrapperGlobalObject>>())
    , jscCallbackFunctionHeapCellType(IsoHeapCellType::Args<JSCCallbackFunction>())
#endif
    , intlCollatorHeapCellType(IsoHeapCellType::Args<IntlCollator>())
    , intlDateTimeFormatHeapCellType(IsoHeapCellType::Args<IntlDateTimeFormat>())
    , intlDisplayNamesHeapCellType(IsoHeapCellType::Args<IntlDisplayNames>())
    , intlDurationFormatHeapCellType(IsoHeapCellType::Args<IntlDurationFormat>())
    , intlListFormatHeapCellType(IsoHeapCellType::Args<IntlListFormat>())
    , intlLocaleHeapCellType(IsoHeapCellType::Args<IntlLocale>())
    , intlNumberFormatHeapCellType(IsoHeapCellType::Args<IntlNumberFormat>())
    , intlPluralRulesHeapCellType(IsoHeapCellType::Args<IntlPluralRules>())
    , intlRelativeTimeFormatHeapCellType(IsoHeapCellType::Args<IntlRelativeTimeFormat>())
    , intlSegmentIteratorHeapCellType(IsoHeapCellType::Args<IntlSegmentIterator>())
    , intlSegmenterHeapCellType(IsoHeapCellType::Args<IntlSegmenter>())
    , intlSegmentsHeapCellType(IsoHeapCellType::Args<IntlSegments>())
#if ENABLE(FFI)
    , ffiFunctionHeapCellType(IsoHeapCellType::Args<JSFFIFunction>())
    , ffiCallbackHeapCellType(IsoHeapCellType::Args<JSFFICallback>())
#endif
#if ENABLE(WEBASSEMBLY)
    , webAssemblyExceptionHeapCellType(IsoHeapCellType::Args<JSWebAssemblyException>())
    , webAssemblyFunctionHeapCellType(IsoHeapCellType::Args<WebAssemblyFunction>())
    , webAssemblyGlobalHeapCellType(IsoHeapCellType::Args<JSWebAssemblyGlobal>())
    , webAssemblyInstanceHeapCellType(IsoHeapCellType::Args<JSWebAssemblyInstance>())
    , webAssemblyMemoryHeapCellType(IsoHeapCellType::Args<JSWebAssemblyMemory>())
    , webAssemblyModuleHeapCellType(IsoHeapCellType::Args<JSWebAssemblyModule>())
    , webAssemblyModuleRecordHeapCellType(IsoHeapCellType::Args<WebAssemblyModuleRecord>())
    , webAssemblyTableHeapCellType(IsoHeapCellType::Args<JSWebAssemblyTable>())
    , webAssemblyTagHeapCellType(IsoHeapCellType::Args<JSWebAssemblyTag>())
#endif
    // AlignedMemoryAllocators
    , fastMallocAllocator(makeUnique<FastMallocAlignedMemoryAllocator>(FastMallocAlignedMemoryAllocator::Purpose::Auxiliary))
#if BUSE(HARDENED_MALLOC)
    , fastMallocCellAllocator(makeUnique<FastMallocAlignedMemoryAllocator>(FastMallocAlignedMemoryAllocator::Purpose::Cells))
#endif
    , primitiveGigacageAllocator(makeUnique<GigacageAlignedMemoryAllocator>(Gigacage::Primitive))
    , structureAllocator(makeUnique<StructureAlignedMemoryAllocator>())
    , cagedAllocator(MarkedBlockCage::isEnabled() ? makeUnique<CagedAlignedMemoryAllocator>() : nullptr)

    // Subspaces
    , primitiveGigacageAuxiliarySpace("Primitive Gigacage Auxiliary"_s, *this, auxiliaryHeapCellType, primitiveGigacageAllocator.get()) // Hash:0x3e7cd762
    , auxiliarySpace("Auxiliary"_s, *this, auxiliaryHeapCellType, fastMallocAllocator.get()) // Hash:0x96255ba1
    , immutableButterflyAuxiliarySpace("ImmutableButterfly JSCellWithIndexingHeader"_s, *this, immutableButterflyHeapCellType, cellAllocator()) // Hash:0xaadcb3c1
    , cellSpace("JSCell"_s, *this, cellHeapCellType, cellAllocator()) // Hash:0xadfb5a79
#if BUSE(HARDENED_MALLOC)
    , arrayWithStorageCellSpace("JSArray with storage"_s, *this, cellHeapCellType, cellAllocator())
    , bigIntCellSpace("JSBigInt"_s, *this, cellHeapCellType, cellAllocator())
    , savedFrameCellSpace("AOT SavedFrame"_s, *this, cellHeapCellType, cellAllocator())
    , compactTableCellSpace("AOT CompactTable"_s, *this, cellHeapCellType, cellAllocator())
#endif
    , destructibleObjectSpace("JSDestructibleObject"_s, *this, destructibleObjectHeapCellType, cellAllocator()) // Hash:0x4f5ed7a9
    FOR_EACH_JSC_COMMON_ISO_SUBSPACE(INIT_SERVER_ISO_SUBSPACE)
    FOR_EACH_JSC_STATIC_STRUCTURE_ISO_SUBSPACE(INIT_SERVER_STRUCTURE_ISO_SUBSPACE)
    , codeBlockSpaceAndSet ISO_SUBSPACE_INIT(*this, destructibleCellHeapCellType, CodeBlock) // Hash:0x2b743c6a
    , functionExecutableSpaceAndSet ISO_SUBSPACE_INIT(*this, destructibleCellHeapCellType, FunctionExecutable) // Hash:0xbcb36268
    , programExecutableSpaceAndSet ISO_SUBSPACE_INIT(*this, destructibleCellHeapCellType, ProgramExecutable) // Hash:0x4c9208f7
    , unlinkedFunctionExecutableSpaceAndSet ISO_SUBSPACE_INIT(*this, destructibleCellHeapCellType, UnlinkedFunctionExecutable) // Hash:0x3ba0f4e1

{
    if (Options::forceFencedBarrier()) {
        m_mutatorShouldBeFenced = true;
        m_concurrentReaderCount.store(1);
        m_barrierThreshold = tautologicalThreshold;
    }

    m_worldState.store(0);

    if (Options::verifyHeap())
        m_verifier = makeUnique<HeapVerifier>(this, Options::numberOfGCCyclesToRecordForVerification());

    // When memory is critical, allow allocating 25% of the amount above the critical threshold before collecting.
    size_t memoryAboveCriticalThreshold = static_cast<size_t>(static_cast<double>(m_ramSize) * (1.0 - Options::criticalGCMemoryThreshold()));
    m_maxEdenSizeWhenCritical = memoryAboveCriticalThreshold / 4;

    m_validatesCellVisits = Options::verifyGC();
}

#undef INIT_SERVER_ISO_SUBSPACE
#undef INIT_SERVER_STRUCTURE_ISO_SUBSPACE

Heap::~Heap()
{
    ASSERT(m_concurrentReaderCount.load() == m_mutatorShouldBeFenced);

    // Scribble m_worldState to make it clear that the heap has already been destroyed if we crash in checkConn
    m_worldState.store(0xbadbeeffu);

    m_mutatorMarkStack->clear();

    {
        Locker locker { m_weakBlockLock };
        while (WeakBlock* block = m_detachedWeakBlocks.removeHead())
            WeakBlock::destroy(*this, block);
        destroyAllPooledWeakBlocks();
    }
    ASSERT(!m_weakBlockCount);
}

MarkedBlockCage& Heap::cage()
{
    if (!cagedAllocator) [[unlikely]]
        cagedAllocator = makeUnique<CagedAlignedMemoryAllocator>();
    return cagedAllocator->cage();
}

AlignedMemoryAllocator* Heap::cellAllocator()
{
    if (MarkedBlockCage::isEnabled())
        return cagedAllocator.get();
#if BUSE(HARDENED_MALLOC)
    return fastMallocCellAllocator.get();
#else
    return fastMallocAllocator.get(); // Directories of one allocator take each other's empty blocks.
#endif
}

void Heap::dumpHeapStatisticsAtVMDestruction()
{
    unsigned counter = 0;
    HeapIterationScope iterationScope(*this);
    m_objectSpace.forEachBlock([&] (MarkedBlock::Handle* block) {
        unsigned live = 0;
        block->forEachLiveCell([&] (size_t, HeapCell*, HeapCell::Kind) {
            live++;
            return IterationStatus::Continue;
        });
        dataLogLn("[", counter++, "] ", block->cellSize(), ", ", live, " / ", block->cellsPerBlock(), " ", static_cast<double>(live) / block->cellsPerBlock() * 100, "% ", block->attributes(), " ", block->subspace()->name());
        block->forEachLiveCell([&] (size_t, HeapCell* heapCell, HeapCell::Kind kind) {
            if (kind == HeapCell::Kind::JSCell) {
                auto* cell = static_cast<JSCell*>(heapCell);
                if (cell->isObject())
                    dataLogLn("    ", JSValue((JSObject*)cell));
                else
                    dataLogLn("    ", *cell);
            }
            return IterationStatus::Continue;
        });
    });
}

// The VM is being destroyed and the collector will never run again.
void Heap::shutDown()
{
    MonotonicTime before;
    if (Options::logGC()) [[unlikely]] {
        before = MonotonicTime::now();
        dataLog("[GC<", RawPointer(this), ">: shutdown: ");
    }
    
    m_isShuttingDown = true;
    
    RELEASE_ASSERT(!vm().entryScope);
    RELEASE_ASSERT(m_mutatorState == MutatorState::Running);
    
    // notifyIsSafeToCollect() joins and sets m_isSafeToCollect, except with Options::useGC() off.
    bool hadJoined = m_isSafeToCollect;

    // Prevent new collections from being started. This is probably not even necessary, since we're not
    // going to call into anything that starts collections. Still, this makes the algorithm more
    // obviously sound.
    m_isSafeToCollect = false;
    dataLogIf(Options::logGC(), "disabled collection, ");

    assertIsAccessHolder();
    if (hadJoined) {
        waitForMembershipChange(m_collector->requestMembershipChange({ Collector::MembershipChange::Kind::Leave, this, nullptr }));
        dataLogIf(Options::logGC(), "left the collector, ");
    }

    if (m_localCollector) {
        m_localCollector->shutDown();
        dataLogIf(Options::logGC(), "stopped the collector's threads, ");
    }

    if (Options::dumpHeapStatisticsAtVMDestruction()) [[unlikely]]
        dumpHeapStatisticsAtVMDestruction();

    lastChanceToFinalize();
    dataLogIf(Options::logGC(), (MonotonicTime::now() - before).milliseconds(), "ms]\n");
}

// Run all pending finalizers now because we won't get another chance.
void Heap::lastChanceToFinalize()
{
    m_arrayBuffers.lastChanceToFinalize();
    m_objectSpace.lastChanceToFinalize();
    releaseDelayedReleasedObjects();
#if ENABLE(WEBASSEMBLY)
    Wasm::TypeInformation::cleanupIfRequested();
#endif

    m_objectSpace.freeMemory();
}

#if ASSERT_ENABLED
void Heap::assertIsAccessHolder() const
{
    ASSERT(currentThreadIsAccessHolder());
}

void Heap::assertIsExclusiveAccessHolder() const
{
    assertIsAccessHolder();
    ASSERT(m_accessHolderCount.loadRelaxed() == 1);
}

void Heap::assertIsExclusiveAccessHolderOrConductorWithWorldStopped() const
{
    if (worldIsStopped())
        ASSERT(m_collector->currentThreadIsConductor());
    else
        assertIsExclusiveAccessHolder();
}

bool Heap::currentThreadIsAccessHolder() const
{
    return !worldIsStopped() && currentThreadAcquiredAccess();
}

bool Heap::currentThreadAcquiredAccess() const
{
    if (!hasAccess())
        return false;
    if (vm().apiLock().isWebThreadAware()) {
        // In iOS's legacy WebKit, the UI thread and WebThread share heap access: one of them acquired it, and whichever
        // holds the web lock uses it. isMainThread() is true only on the thread holding that lock.
        return isMainThread();
    }
    return m_accessHolderThreadUID.loadRelaxed() == Thread::currentSingleton().uid();
}
#endif

void Heap::releaseDelayedReleasedObjects()
{
#if USE(FOUNDATION) || defined(JSC_GLIB_API_ENABLED)
    // We need to guard against the case that releasing an object can create more objects due to the
    // release calling into JS. When those JS call(s) exit and all locks are being dropped we end up
    // back here and could try to recursively release objects. We guard that with a recursive entry
    // count. Only the initial call will release objects, recursive calls simple return and let the
    // the initial call to the function take care of any objects created during release time.
    // This also means that we need to loop until there are no objects in m_delayedReleaseObjects
    // and use a temp Vector for the actual releasing.
    if (!m_delayedReleaseRecursionCount++) {
        while (!m_delayedReleaseObjects.isEmpty()) {
            ASSERT(vm().currentThreadIsHoldingAPILock());

            auto objectsToRelease = WTF::move(m_delayedReleaseObjects);

            {
                // We need to drop locks before calling out to arbitrary code.
                JSLock::DropAllLocks dropAllLocks(vm());

#if USE(FOUNDATION)
                void* context = objc_autoreleasePoolPush();
#endif
                objectsToRelease.clear();
#if USE(FOUNDATION)
                objc_autoreleasePoolPop(context);
#endif
            }
        }
    }
    m_delayedReleaseRecursionCount--;
#endif
}

void Heap::reportExtraMemoryAllocatedPossiblyFromAlreadyMarkedCell(const JSCell* cell, size_t size)
{
    ASSERT(cell);

    // Increasing extraMemory of already marked objects will not be visible as a retained memory.
    // We need to report this additionally to tell GC that we get additional extra memory now,
    // and GC needs to consider scheduling GC based on this increase.

    if (mutatorShouldBeFenced()) [[unlikely]] {
        // In this case, the barrierThreshold is the tautological threshold, so cell could still be
        // not black. But we can't know for sure until we fire off a fence.
        WTF::storeLoadFence();
        if (cell->cellState() != CellState::PossiblyBlack)
            return;

        WTF::loadLoadFence();
        if (!isMarked(cell)) {
            // During a full collection a store into an unmarked object that had surivived past
            // collections will manifest as a store to an unmarked PossiblyBlack object. If the
            // object gets marked at some time after this then it will go down the normal marking
            // path. So, we don't have to remember this object. We could return here. But we go
            // further and attempt to re-white the object.
            ASSERT(m_collectionScope && m_collectionScope.value() == CollectionScope::Full);
            return;
        }
    } else
        ASSERT(isMarked(cell));

    // It could be that the object was *just* marked. This means that the collector may set the
    // state to DefinitelyGrey and then to PossiblyOldOrBlack at any time. It's OK for us to
    // race with the collector here. If we win then this is accurate because the object _will_
    // get scanned again. If we lose then someone else will barrier the object again. That would
    // be unfortunate but not the end of the world.
    reportExtraMemoryVisited(size);
}

void Heap::reportExtraMemoryAllocatedSlowCase(GCDeferralContext* deferralContext, const JSCell* cell, size_t size)
{
    ASSERT(deferralContext || isDeferred() || !AssertNoGC::isInEffectOnCurrentThread());
    if constexpr (validateDFGDoesGC)
        vm().verifyCanGC();

    m_hasAllocatedSinceLastCollection = true;
    m_extraMemoryBytesSinceLastCollectionCheck += size;
    bool shouldCheckForCollection = m_extraMemoryBytesSinceLastCollectionCheck >= MarkedBlock::blockSize;
    if (shouldCheckForCollection) {
        m_extraMemoryBytesSinceLastCollectionCheck = 0;
        didAllocate(size);
    } else {
        m_nonOversizedBytesAllocatedThisCycle += size;
        performIncrement(size);
    }
    if (cell) {
        ASSERT(cell->heap() == this);
        if (isWithinThreshold(cell->cellState(), barrierThreshold())) [[unlikely]]
            reportExtraMemoryAllocatedPossiblyFromAlreadyMarkedCell(cell, size);
    }
    if (shouldCheckForCollection)
        collectIfNecessaryOrDefer(deferralContext);
}

void Heap::deprecatedReportExtraMemorySlowCase(size_t size)
{
    // FIXME: Change this to use SaturatingArithmetic when available.
    // https://bugs.webkit.org/show_bug.cgi?id=170411
    CheckedSize checkedNewSize = m_deprecatedExtraMemorySize;
    checkedNewSize += size;
    size_t newSize = std::numeric_limits<size_t>::max();
    if (!checkedNewSize.hasOverflowed()) [[likely]]
        newSize = checkedNewSize.value();
    m_deprecatedExtraMemorySize = newSize;
    reportExtraMemoryAllocatedSlowCase(nullptr, nullptr, size);
}

#if USE(MEMORY_FOOTPRINT_API) && USE(BUN_JSC_ADDITIONS)
// Kept out of line. Link-time optimization would otherwise inline this, down to the struct that WTF::memoryFootprint() fills, into collectNow() and the
// allocation slow path. Their frames are on the stack during a collection, and a stale copy of a pointer left in an unwritten word of that struct keeps its object alive.
static NEVER_INLINE bool isOverCriticalMemoryThreshold()
{
    return WTF::percentAvailableMemoryInUse() > Options::criticalGCMemoryThreshold();
}
#endif

bool Heap::overCriticalMemoryThreshold(MemoryThresholdCallType memoryThresholdCallType)
{
#if USE(MEMORY_FOOTPRINT_API)
    if (memoryThresholdCallType == MemoryThresholdCallType::Direct || ++m_percentAvailableMemoryCachedCallCount >= 100) {
#if USE(BUN_JSC_ADDITIONS)
        m_overCriticalMemoryThreshold = isOverCriticalMemoryThreshold();
#else
        m_overCriticalMemoryThreshold = WTF::percentAvailableMemoryInUse() > Options::criticalGCMemoryThreshold();
#endif
        m_percentAvailableMemoryCachedCallCount = 0;
    }

    return m_overCriticalMemoryThreshold;
#else
    UNUSED_PARAM(memoryThresholdCallType);
    return false;
#endif
}

size_t Heap::effectiveMaxEdenSize()
{
    if (overCriticalMemoryThreshold())
        return std::min(m_maxEdenSize, m_maxEdenSizeWhenCritical);
    return m_maxEdenSize;
}

void Heap::reportAbandonedObjectGraph()
{
    // Our clients don't know exactly how much memory they
    // are abandoning so we just guess for them.
    size_t abandonedBytes = static_cast<size_t>(0.1 * capacity());

    m_bytesAbandonedSinceLastFullCollect += abandonedBytes;

    // We want to accelerate the next collection. Because memory has just
    // been abandoned, the next collection has the potential to
    // be more profitable. Since allocation is the trigger for collection, 
    // we hasten the next collection by pretending that we've allocated more memory. 
    if (m_fullActivityCallback) {
        m_fullActivityCallback->didAllocate(*this,
            m_sizeAfterLastCollect - m_sizeAfterLastFullCollect + totalBytesAllocatedThisCycle() + m_bytesAbandonedSinceLastFullCollect);
    }
}

void Heap::protect(JSValue k)
{
    ASSERT(k);
    ASSERT(vm().currentThreadIsHoldingAPILock());

    if (!k.isCell())
        return;

    ASSERT(k.asCell()->heap() == this);
    m_protectedValues.add(k.asCell());
}

bool Heap::unprotect(JSValue k)
{
    ASSERT(k);
    ASSERT(vm().currentThreadIsHoldingAPILock());

    if (!k.isCell())
        return false;

    ASSERT(k.asCell()->heap() == this);
    return m_protectedValues.remove(k.asCell());
}

void Heap::addGCAwareJITStubRoutine(GCAwareJITStubRoutine* routine)
{
    m_jitStubRoutines->add(routine);
}

void Heap::addReference(JSCell* cell, ArrayBuffer* buffer, size_t bytesAlreadyReported)
{
    ASSERT(cell->heap() == this);
    if (MarkedBlockCage::isRequired()) [[unlikely]]
        cage().willAddArrayBuffer(vm());
    if (m_arrayBuffers.addReference(cell, buffer)) {
        size_t size = buffer->gcSizeEstimateInBytes();
        ASSERT(bytesAlreadyReported <= size);
        reportExtraMemoryAllocatedSlowCase(nullptr, nullptr, size - std::min(size, bytesAlreadyReported));
    }
}

bool Heap::tryGrowListOfArrayBuffersEarly()
{
    return m_arrayBuffers.tryGrowEarly();
}

bool Heap::tryReserveCapacityForNewArrayBuffer()
{
    return m_arrayBuffers.tryReserveCapacityForNewObject();
}

template<typename CellType, typename CellSet>
void Heap::reconcileWeakReferencesInMarkedCells(CellSet& cellSet, CollectionScope collectionScope)
{
    cellSet.forEachMarkedCell(
        [&] (HeapCell* cell, HeapCell::Kind) {
            static_cast<CellType*>(cell)->reconcileWeakReferencesAtGCEnd(vm(), collectionScope);
        });
}

void Heap::reconcileCodeBlockOwnDataInParallel()
{
    forEachCodeBlockSpace(
        [&](auto& space) {
            m_collector->runTaskInParallel(space.set.template forEachMarkedCellInParallel<SlotVisitor>(
                [](SlotVisitor&, HeapCell* cell, HeapCell::Kind) {
                    static_cast<CodeBlock*>(cell)->reconcileOwnDataAtGCEnd();
                }));
        });
}

// Nearly every live FunctionExecutable and SymbolTable has only live referents, so let the marking
// helpers find the few that do not; reconcileWeakReferencesAtGCEnd() then visits only those serially.
// An UnlinkedFunctionExecutable touches only itself and its bit in a cell set, so it is reconciled here entirely.
void Heap::reconcileWeakReferencesInParallel()
{
    // FunctionExecutable requires all live instances to be processed, so iterate the whole space rather than a tracking set.
    m_collector->runTaskInParallel(functionExecutableSpaceAndSet.space.forEachMarkedCellInParallel<SlotVisitor>(
        [this](SlotVisitor&, HeapCell* cell, HeapCell::Kind) {
            auto* executable = static_cast<FunctionExecutable*>(cell);
            if (!executable->hasDeadWeakReferenceAtGCEnd(vm())) {
                functionExecutableSpaceAndSet.outputConstraintsSet.remove(executable);
                return;
            }
            Locker locker { m_cellsWithDeadWeakReferencesLock };
            m_functionExecutablesWithDeadWeakReferences.append(executable);
        }));
    m_collector->runTaskInParallel(symbolTableSpace.forEachMarkedCellInParallel<SlotVisitor>(
        [this](SlotVisitor&, HeapCell* cell, HeapCell::Kind) {
            auto* symbolTable = static_cast<SymbolTable*>(cell);
            if (!symbolTable->hasDeadWeakReferenceAtGCEnd(vm()))
                return;
            Locker locker { m_cellsWithDeadWeakReferencesLock };
            m_symbolTablesWithDeadWeakReferences.append(symbolTable);
        }));
    CollectionScope collectionScope = this->collectionScope().value_or(CollectionScope::Full);
    m_collector->runTaskInParallel(unlinkedFunctionExecutableSpaceAndSet.set.forEachMarkedCellInParallel<SlotVisitor>(
        [this, collectionScope](SlotVisitor&, HeapCell* cell, HeapCell::Kind) {
            static_cast<UnlinkedFunctionExecutable*>(cell)->reconcileWeakReferencesAtGCEnd(vm(), collectionScope);
        }));
}

// Drop the old buffers of strings no stack refers to. No GCOwnedDataScope can be reading them, and every compiler
// thread is suspended at a safepoint, so none holds one. A large batch is a long run of free() calls, so the
// marking helpers share it.
void Heap::destroyRetainedStringsInParallel()
{
    auto& strings = m_possiblyAccessedStringsFromConcurrentThreadsOrGCOwnedDataScope;
    if (!strings.isEmpty()) {
        std::atomic<size_t> nextIndex { 0 };
        m_collector->runFunctionInParallel(
            [&](SlotVisitor&) {
                constexpr size_t chunkSize = 256;
                size_t size = strings.size();
                for (;;) {
                    size_t begin = nextIndex.fetch_add(chunkSize, std::memory_order_relaxed);
                    if (begin >= size)
                        return;
                    size_t end = std::min(begin + chunkSize, size);
                    for (size_t i = begin; i < end; ++i) {
                        auto& entry = strings[i];
                        // Bun: an embedder's free function for an external string must not run on two threads at once, and
                        // a substring can hold the last reference to an external string. The conductor drops both below.
                        SUPPRESS_UNCOUNTED_LOCAL StringImpl* impl = entry.second.impl();
                        if (impl && !impl->isExternal() && !impl->isSubString() && !m_stringsFoundOnStack.contains(entry.first))
                            entry.second = String();
                    }
                }
            });
        strings.removeAllMatching([&](const auto& entry) {
            return entry.second.isNull() || !m_stringsFoundOnStack.contains(entry.first);
        });
    }
    m_stringsFoundOnStack.clear();
}

// Weak reference reconciliation: settle every untraced pointer against the liveness that
// marking just established. Must run after marking, because isMarked() only means "dead"
// once the closure is complete, and before sweeping, because a dying referent may still
// need to be identified or read.
void Heap::reconcileWeakReferencesAtGCEnd()
{
    CollectionScope collectionScope = this->collectionScope().value_or(CollectionScope::Full);

#if ENABLE(AOT)
    if (vm().hasCompiledCode())
        AOT::HeapHooks::finalize(vm(), collectionScope);
#endif

    Vector<FunctionExecutable*> functionExecutables;
    Vector<SymbolTable*> symbolTables;
    {
        Locker locker { m_cellsWithDeadWeakReferencesLock };
        functionExecutables = std::exchange(m_functionExecutablesWithDeadWeakReferences, { });
        symbolTables = std::exchange(m_symbolTablesWithDeadWeakReferences, { });
    }

    {
        // Executables go before CodeBlock, since CodeBlock::reconcileWeakReferencesAtGCEnd looks at the owner executable's installed CodeBlock.
        for (auto* executable : functionExecutables)
            executable->reconcileWeakReferencesAtGCEnd(vm(), collectionScope);

        reconcileWeakReferencesInMarkedCells<ProgramExecutable>(programExecutableSpaceAndSet.weakReconciliationSet, collectionScope);
        if (m_evalExecutableSpace)
            reconcileWeakReferencesInMarkedCells<EvalExecutable>(m_evalExecutableSpace->weakReconciliationSet, collectionScope);
        if (m_moduleProgramExecutableSpace)
            reconcileWeakReferencesInMarkedCells<ModuleProgramExecutable>(m_moduleProgramExecutableSpace->weakReconciliationSet, collectionScope);
    }

    for (auto* symbolTable : symbolTables)
        symbolTable->reconcileWeakReferencesAtGCEnd(vm(), collectionScope);

    forEachCodeBlockSpace(
        [&](auto& space) {
            this->reconcileWeakReferencesInMarkedCells<CodeBlock>(space.set, collectionScope);
        });
    if (collectionScope == CollectionScope::Full) {
        reconcileWeakReferencesInMarkedCells<Structure>(structureSpace, collectionScope);
        reconcileWeakReferencesInMarkedCells<BrandedStructure>(brandedStructureSpace, collectionScope);
#if ENABLE(AOT)
        if (m_compiledStructureSpace)
            reconcileWeakReferencesInMarkedCells<AOT::CompiledStructure>(*m_compiledStructureSpace, collectionScope);
#endif
#if ENABLE(WEBASSEMBLY)
        reconcileWeakReferencesInMarkedCells<WebAssemblyGCStructure>(webAssemblyGCStructureSpace, collectionScope);
#endif
    }
    reconcileWeakReferencesInMarkedCells<StructureRareData>(structureRareDataSpace, collectionScope);
    if (m_weakSetSpace)
        reconcileWeakReferencesInMarkedCells<JSWeakSet>(*m_weakSetSpace, collectionScope);
    if (m_weakMapSpace)
        reconcileWeakReferencesInMarkedCells<JSWeakMap>(*m_weakMapSpace, collectionScope);
    if (m_weakObjectRefSpace)
        reconcileWeakReferencesInMarkedCells<JSWeakObjectRef>(*m_weakObjectRefSpace, collectionScope);
    if (m_errorInstanceSpace)
        reconcileWeakReferencesInMarkedCells<ErrorInstance>(*m_errorInstanceSpace, collectionScope);

    // FinalizationRegistries currently rely on serial finalization because they can post tasks to the deferredWorkTimer, which normally expects tasks to only be posted by the API lock holder.
    if (m_finalizationRegistrySpace)
        reconcileWeakReferencesInMarkedCells<JSFinalizationRegistry>(*m_finalizationRegistrySpace, collectionScope);

#if ENABLE(WEBASSEMBLY)
    if (m_webAssemblyInstanceSpace)
        reconcileWeakReferencesInMarkedCells<JSWebAssemblyInstance>(*m_webAssemblyInstanceSpace, collectionScope);
#endif

    vm().reconcileWeakReferencesAtGCEnd();

    if (auto* clientData = vm().clientData)
        clientData->reconcileWeakReferencesAtGCEnd(vm(), collectionScope);
}

void Heap::willStartIterating()
{
    m_objectSpace.willStartIterating();
}

void Heap::didFinishIterating()
{
    m_objectSpace.didFinishIterating();
}

void Heap::completeAllJITPlans()
{
    if (!Options::useJIT())
        return;
#if ENABLE(JIT)
    JITWorklist::ensureGlobalWorklist().completeAllPlansForVM(vm());
#endif // ENABLE(JIT)
}

template<typename Visitor>
void Heap::iterateExecutingAndCompilingCodeBlocks(Visitor& visitor, NOESCAPE const Function<void(CodeBlock*)>& func)
{
    m_codeBlocks->iterateCurrentlyExecuting(func);
#if ENABLE(JIT)
    if (Options::useJIT())
        JITWorklist::ensureGlobalWorklist().iterateCodeBlocksForGC(visitor, vm(), func);
#else
    UNUSED_PARAM(visitor);
#endif // ENABLE(JIT)
}

template<typename Func, typename Visitor>
void Heap::iterateExecutingAndCompilingCodeBlocksWithoutHoldingLocks(Visitor& visitor, NOESCAPE const Func& func)
{
    Vector<CodeBlock*, 256> codeBlocks;
    iterateExecutingAndCompilingCodeBlocks(visitor,
        [&] (CodeBlock* codeBlock) {
            codeBlocks.append(codeBlock);
        });
    for (CodeBlock* codeBlock : codeBlocks)
        func(codeBlock);
}

void Heap::gatherStackRoots(ConservativeRoots& roots)
{
    ASSERT(m_collector->m_conductorThread);
    m_machineThreads->gatherConservativeRoots(roots, *m_jitStubRoutines, *m_codeBlocks, m_collector->m_conductingMutatorState, m_collector->m_conductorThread);
#if ENABLE(C_LOOP)
    vm().cloopStack().gatherConservativeRoots(roots, *m_jitStubRoutines, *m_codeBlocks);
#endif
}

void Heap::gatherVMRoots(ConservativeRoots& roots)
{
    VM& vm = this->vm();
#if ENABLE(DFG_JIT)
    if (Options::useJIT()) {
        vm.gatherScratchBufferRoots(roots);
        vm.scanSideState(roots);
    }
#endif
#if !ENABLE(DFG_JIT)
    UNUSED_PARAM(roots);
    UNUSED_VARIABLE(vm);
#endif
}

void Heap::beginMarking()
{
    TimingScope timingScope(*this, "Heap::beginMarking"_s);
    ASSERT(isInPhase(CollectorPhase::Begin));
    ASSERT(m_collectionScope);
    ASSERT(!m_bytesMarkedThisCycle.load<MemoryOrder::Relaxed>());
    if (*m_collectionScope == CollectionScope::Full)
        m_mutatorMarkStack->clear();
    m_jitStubRoutines->clearMarks();
    m_objectSpace.beginMarking();
    vm().beginMarking();
    setMutatorShouldBeFenced(true);

#if ENABLE(WEBASSEMBLY)
    beginMarkingWasmCallees();
#endif
}

void Heap::removeDeadCompilerWorklistEntries()
{
    if (!Options::useJIT())
        return;
#if ENABLE(JIT)
    ASSERT_IMPLIES(vm().numberOfActiveJITPlans(), m_collector->m_isCompilerThreadsSuspended);
    JITWorklist::ensureGlobalWorklist().removeDeadPlans(vm());
#endif // ENABLE(JIT)
}

struct GatherExtraHeapData : MarkedBlock::CountFunctor {
    GatherExtraHeapData(HeapAnalyzer& analyzer)
        : m_analyzer(analyzer)
    {
    }

    IterationStatus operator()(HeapCell* heapCell, HeapCell::Kind kind) const
    {
        if (isJSCellKind(kind)) {
            JSCell* cell = static_cast<JSCell*>(heapCell);
            cell->methodTable()->analyzeHeap(cell, m_analyzer);
        }
        return IterationStatus::Continue;
    }

    HeapAnalyzer& m_analyzer;
};

void Heap::gatherExtraHeapData(HeapProfiler& heapProfiler)
{
    if (auto* analyzer = heapProfiler.activeHeapAnalyzer()) {
        HeapIterationScope heapIterationScope(*this);
        GatherExtraHeapData functor(*analyzer);
        m_objectSpace.forEachLiveCell(heapIterationScope, functor);
    }
}

struct RemoveDeadHeapSnapshotNodes : MarkedBlock::CountFunctor {
    RemoveDeadHeapSnapshotNodes(HeapSnapshot& snapshot)
        : m_snapshot(snapshot)
    {
    }

    IterationStatus operator()(HeapCell* cell, HeapCell::Kind kind) const
    {
        if (isJSCellKind(kind))
            m_snapshot.sweepCell(static_cast<JSCell*>(cell));
        return IterationStatus::Continue;
    }

    HeapSnapshot& m_snapshot;
};

void Heap::removeDeadHeapSnapshotNodes(HeapProfiler& heapProfiler)
{
    if (HeapSnapshot* snapshot = heapProfiler.mostRecentSnapshot()) {
        HeapIterationScope heapIterationScope(*this);
        RemoveDeadHeapSnapshotNodes functor(*snapshot);
        m_objectSpace.forEachDeadCell(heapIterationScope, functor);
        snapshot->shrinkToFit();
    }
}

void Heap::rememberExecutingAndCompilingCodeBlocks()
{
    ASSERT(isInPhase(CollectorPhase::End));
    iterateExecutingAndCompilingCodeBlocks(*m_mutatorSlotVisitor,
        [&] (CodeBlock* codeBlock) {
            writeBarrier(codeBlock);
        });
}

void Heap::updateOldGenerationCellBytes(size_t bytesMarked)
{
    if (m_collectionScope && m_collectionScope.value() == CollectionScope::Full) {
        m_oldGenerationCellBytesAtStartOfLastFullCollect = m_oldGenerationCellBytes;
        m_oldGenerationCellBytes = 0;
    }
    m_oldGenerationCellBytes += bytesMarked;
}

void Heap::endMarking()
{
    ASSERT(isInPhase(CollectorPhase::End));
    ASSERT(m_objectSpace.isMarking());

    updateOldGenerationCellBytes(m_bytesMarkedThisCycle.exchange<MemoryOrder::Relaxed>(0));

    m_objectSpace.endMarking();
    trimPooledWeakBlocksAfterMarking();
    setMutatorShouldBeFenced(Options::forceFencedBarrier());
#if USE(BUN_JSC_ADDITIONS)
    if (vm().clientData) {
        if (auto* table = vm().clientData->decoderStringTable())
            table->didFinishCollection();
    }
#endif

#if ENABLE(WEBASSEMBLY)
    releaseUnmarkedWasmCallees();
#endif
}

void Heap::verifyHeapAfterMarking()
{
    ASSERT(isInPhase(CollectorPhase::End));
    ASSERT(!m_objectSpace.isMarking());

    if (m_verifier) [[unlikely]] {
        m_verifier->gatherLiveCells(HeapVerifier::Phase::AfterMarking);
        m_verifier->verify(HeapVerifier::Phase::AfterMarking);
    }
}

bool Heap::canSkipMarking() const
{
    return isEdenCollectionWithEmptyEden() && !m_verifier && !Options::verifyGC() && !m_validatesCellVisits;
}

void Heap::pruneDeadReferences()
{
    ASSERT(isInPhase(CollectorPhase::End));
    ASSERT(!m_objectSpace.isMarking());

    m_didSkipMarkingInLastCollection = canSkipMarking();
    if (m_didSkipMarkingInLastCollection)
        return;

    if (vm().typeProfiler())
        vm().typeProfiler()->invalidateTypeSetCache(vm());

    cancelDeferredWorkIfNeeded();
    reapWeakHandles();
    reconcileWeakGCHashTables();
    snapshotUnswept();
    reconcileWeakReferencesAtGCEnd();
    removeDeadCompilerWorklistEntries();
    deleteUnmarkedCompiledCode();
    if (m_collectionScope == CollectionScope::Full)
        releaseUnusedSharedBaselineCode();

    m_codeBlocks->iterateCurrentlyExecuting(
        [&] (CodeBlock* codeBlock) {
            writeBarrier(codeBlock);
        });
    m_codeBlocks->clearCurrentlyExecutingAndRemoveDeadCodeBlocks(vm());
}

void Heap::prepareForAllocation()
{
    ASSERT(isInPhase(CollectorPhase::End));
    ASSERT(!m_objectSpace.isMarking());

    if (!isEdenCollectionWithEmptyEden())
        m_sweeper->startSweeping(*this);

    m_objectSpace.prepareForAllocation();
#if ASAN_ENABLED
    if (Options::runsCompiledImage()) {
        m_objectSpace.forEachBlock([&](MarkedBlock::Handle* handle) {
            handle->poisonDeadCellsIfUnswept();
        });
    }
#endif
    updateAllocationLimits();

    if (m_verifier) [[unlikely]] {
        m_verifier->trimDeadCells();
        m_verifier->verify(HeapVerifier::Phase::AfterGC);
    }
}

size_t Heap::objectCount()
{
    return m_objectSpace.objectCount();
}

size_t Heap::arrayBufferSize()
{
    return m_arrayBuffers.size();
}

size_t Heap::extraMemorySize()
{
    // FIXME: Change this to use SaturatingArithmetic when available.
    // https://bugs.webkit.org/show_bug.cgi?id=170411
    CheckedSize checkedTotal = m_extraMemorySize;
    checkedTotal += m_deprecatedExtraMemorySize;
    checkedTotal += m_arrayBuffers.size();
    size_t total = std::numeric_limits<size_t>::max();
    if (!checkedTotal.hasOverflowed()) [[likely]]
        total = checkedTotal.value();

    // It would be nice to have `ASSERT(m_objectSpace.capacity() >= m_objectSpace.size());` here but `m_objectSpace.size()`
    // requires having heap access which thread might not. Specifically, we might be called from the resource usage thread.
    return std::min(total, std::numeric_limits<size_t>::max() - m_objectSpace.capacity());
}

size_t Heap::size()
{
    return m_objectSpace.size() + extraMemorySize();
}

size_t Heap::capacity()
{
    return m_objectSpace.capacity() + extraMemorySize();
}

size_t Heap::protectedGlobalObjectCount()
{
    size_t result = 0;
    forEachProtectedCell(
        [&] (JSCell* cell) {
            if (cell->isObject() && asObject(cell)->isGlobalObject())
                result++;
        });
    return result;
}

size_t Heap::globalObjectCount()
{
    HeapIterationScope iterationScope(*this);
    size_t result = 0;
    m_objectSpace.forEachLiveCell(
        iterationScope,
        [&] (HeapCell* heapCell, HeapCell::Kind kind) -> IterationStatus {
            if (!isJSCellKind(kind))
                return IterationStatus::Continue;
            JSCell* cell = static_cast<JSCell*>(heapCell);
            if (cell->isObject() && asObject(cell)->isGlobalObject())
                result++;
            return IterationStatus::Continue;
        });
    return result;
}

size_t Heap::protectedObjectCount()
{
    size_t result = 0;
    forEachProtectedCell(
        [&] (JSCell*) {
            result++;
        });
    return result;
}

TypeCountSet Heap::protectedObjectTypeCounts()
{
    TypeCountSet result;
    forEachProtectedCell(
        [&] (JSCell* cell) {
            recordType(result, cell);
        });
    return result;
}

TypeCountSet Heap::objectTypeCounts()
{
    TypeCountSet result;
    HeapIterationScope iterationScope(*this);
    m_objectSpace.forEachLiveCell(
        iterationScope,
        [&] (HeapCell* cell, HeapCell::Kind kind) -> IterationStatus {
            if (isJSCellKind(kind))
                recordType(result, static_cast<JSCell*>(cell));
            return IterationStatus::Continue;
        });
    return result;
}

void Heap::deleteAllCodeBlocks(DeleteAllCodeEffort effort, bool keepWhatNeedsParsing)
{
    if (m_collectionScope && effort == DeleteAllCodeIfNotCollecting)
        return;

    VM& vm = this->vm();
    PreventCollectionScope preventCollectionScope(*this);
    
    // If JavaScript is running, it's not safe to delete all JavaScript code, since
    // we'll end up returning to deleted code.
    RELEASE_ASSERT(!vm.entryScope);
    RELEASE_ASSERT(!m_collectionScope);

    completeAllJITPlans();

    HashSet<SymbolTable*> unfinishedModuleScopes;
    if (!keepWhatNeedsParsing && m_jsModuleRecordSpace) {
        HeapIterationScope heapIterationScope(*this);
        m_jsModuleRecordSpace->forEachLiveCell([&] (HeapCell* cell, HeapCell::Kind) {
            auto* record = static_cast<JSModuleRecord*>(cell);
            JSModuleEnvironment* environment = record->moduleEnvironmentMayBeNull();
            if (environment && !record->isTopLevelExecutionFinished() && !(record->evaluationError() && record->status() == CyclicModuleRecord::Status::Evaluated))
                unfinishedModuleScopes.add(environment->symbolTable());
        });
    }

    forEachScriptExecutableSpace(
        [&] (auto& spaceAndSet) {
            HeapIterationScope heapIterationScope(*this);
            auto& set = spaceAndSet.clearableCodeSet;
            set.forEachLiveCell(
                [&] (HeapCell* cell, HeapCell::Kind) {
                    ScriptExecutable* executable = static_cast<ScriptExecutable*>(cell);
                    bool isUnfinishedModule = executable->type() == ModuleProgramExecutableType
                        && unfinishedModuleScopes.contains(static_cast<ModuleProgramExecutable*>(executable)->moduleEnvironmentSymbolTable());
                    executable->clearCode(set, keepWhatNeedsParsing || isUnfinishedModule ? ScriptExecutable::ClearCode::KeepWhatNeedsParsing : ScriptExecutable::ClearCode::All);
                });
        });

    // MicrotaskCallCache lives outside any CodeBlock and keys its cached entry points on the callee's
    // executable, so after the code is detached above its callee check would still hit and call into it.
    vm.clearMicrotaskCallCaches();

#if ENABLE(WEBASSEMBLY)
    {
        // We must ensure that we clear the JS call ICs from Wasm. Otherwise, Wasm will
        // have no idea that we cleared the code from all of the Executables in the
        // VM. This could leave Wasm in an inconsistent state where it has an IC that
        // points into a CodeBlock that could be dead. The IC will still succeed because
        // it uses a callee check, but then it will call into dead code.

        // PreciseAllocations are always eagerly swept so we don't have to worry about handling instances pending destruction thus need a HeapIterationScope
        if (m_webAssemblyInstanceSpace) {
            m_webAssemblyInstanceSpace->forEachLiveCell([&] (HeapCell* cell, HeapCell::Kind kind) {
                ASSERT_UNUSED(kind, kind == HeapCell::JSCell);
                static_cast<JSWebAssemblyInstance*>(cell)->clearJSCallICs(vm);
            });
        }
    }
#endif
}

void Heap::deleteAllUnlinkedCodeBlocks(DeleteAllCodeEffort effort, OptionSet<UnlinkedCodeToDelete> which)
{
    if (m_collectionScope && effort == DeleteAllCodeIfNotCollecting)
        return;

    VM& vm = this->vm();
    // Shared Baseline code, below, still goes.
    if (vm.keepsUnlinkedCode()) [[unlikely]]
        which.remove({ UnlinkedCodeToDelete::Generated, UnlinkedCodeToDelete::RecoverableFromCache });
    PreventCollectionScope preventCollectionScope(*this);

    RELEASE_ASSERT(!m_collectionScope);

#if USE(BUN_JSC_ADDITIONS)
    // Compiler threads read unlinked code blocks through the CodeBlocks they compile: either those keep theirs, or
    // there are none left to compile. Finishing the compilations that are ready allocates (DFG::LazyJSValue), so that
    // happens before the heap is prepared for iteration, as in deleteAllCodeBlocks().
    // What they allocate must not start a collection either (this thread could still start one): returning code to its
    // cache rewrites an executable's code block slots into something a marker must not see half done.
    bool returnsCodeToCache = which.contains(UnlinkedCodeToDelete::RecoverableFromCache);
    HashSet<UnlinkedCodeBlock*> linkedAgainst;
    std::optional<DeferGC> deferGC;
    if (returnsCodeToCache) {
        deferGC.emplace(vm);
        if (which.contains(UnlinkedCodeToDelete::OnlyWithoutLinkedCode)) {
            forEachCodeBlock([&](CodeBlock* codeBlock) {
                linkedAgainst.add(codeBlock->unlinkedCodeBlock());
            });
        } else
            completeAllJITPlans();
        RELEASE_ASSERT(!m_collectionScope);
    }
#endif

    HeapIterationScope heapIterationScope(*this);
#if USE(BUN_JSC_ADDITIONS)
    if (returnsCodeToCache) {
        // Only the body of a generator or of an async function can be suspended, so all other code goes back at once. A body
        // that has code to give back waits until it is known which bodies are suspended: that takes a walk over the whole
        // cell space, which a VM without such a body is spared.
        // (Executables decoded from a cache are not in the set below; it only tracks the ones holding generated code.)
        Vector<UnlinkedFunctionExecutable*> bodies;
        unlinkedFunctionExecutableSpaceAndSet.space.forEachLiveCell(
            [&] (HeapCell* cell, HeapCell::Kind) {
                auto* executable = static_cast<UnlinkedFunctionExecutable*>(cell);
                if (!isGeneratorOrAsyncFunctionBodyParseMode(executable->parseMode()))
                    executable->returnCodeToCache(vm, linkedAgainst);
                else if (executable->holdsCodeOfPersistentPayload())
                    bodies.append(executable);
            });
        if (!bodies.isEmpty()) {
            // A generator or an async function that is suspended resumes in the code it is suspended in: its CodeBlock may have
            // been jettisoned for old age, so nothing links against that code now, but it is about to be linked again, and
            // decoding it again first would only hand the resumed activation new copies of everything it already has.
            // Suspended, or not started yet: the state is a resume point (not negative). One that is running has a CodeBlock,
            // and one that has finished is Completed, or for an async function, which never gets there, still Executing.
            HashSet<UnlinkedFunctionExecutable*> suspended;
            auto addIfSuspended = [&] (JSValue state, JSValue next) {
                if (!state.isInt32() || state.asInt32() < static_cast<int32_t>(JSGenerator::State::Init))
                    return;
                auto* function = dynamicDowncast<JSFunction>(next);
                if (!function || function->isHostOrBuiltinFunction())
                    return;
                suspended.add(function->jsExecutable()->unlinkedExecutable());
            };
            auto addIfSuspendedGenerator = [&]<typename GeneratorType>(JSCell* cell) {
                auto* generator = uncheckedDowncast<GeneratorType>(cell);
                addIfSuspended(generator->internalField(GeneratorType::Field::State).get(), generator->internalField(GeneratorType::Field::Next).get());
            };
            // A generator holds the locals of its suspended body, so it has no size of its own and lies in the cell space, among other cells.
            cellSpace.forEachLiveCell([&] (HeapCell* heapCell, HeapCell::Kind kind) {
                if (!isJSCellKind(kind))
                    return;
                auto* cell = static_cast<JSCell*>(heapCell);
                switch (cell->type()) {
                case JSGeneratorType:
                    addIfSuspendedGenerator.template operator()<JSGenerator>(cell);
                    break;
                case JSAsyncGeneratorType:
                    addIfSuspendedGenerator.template operator()<JSAsyncGenerator>(cell);
                    break;
                case JSAsyncFunctionGeneratorType:
                    addIfSuspendedGenerator.template operator()<JSAsyncFunctionGenerator>(cell);
                    break;
                default:
                    break;
                }
            });

            for (UnlinkedFunctionExecutable* executable : bodies) {
                if (!suspended.contains(executable))
                    executable->returnCodeToCache(vm, linkedAgainst);
            }
        }
    }
#endif
    if (which.contains(UnlinkedCodeToDelete::Generated)) {
        unlinkedFunctionExecutableSpaceAndSet.set.forEachLiveCell(
            [&] (HeapCell* cell, HeapCell::Kind) {
                UnlinkedFunctionExecutable* executable = static_cast<UnlinkedFunctionExecutable*>(cell);
                executable->clearCode(vm);
            });
    }

#if ENABLE(JIT)
    // Shareable Baseline JIT code is cached on UnlinkedCodeBlock::m_unlinkedBaselineCode (populated by
    // CodeBlock::setupWithUnlinkedBaselineCode). That cache is not owned by any linked CodeBlock or
    // executable, so it survives deleteAllCodeBlocks and is otherwise only released when the
    // UnlinkedCodeBlock itself is collected. A "warm" UnlinkedCodeBlock can therefore pin Baseline JIT
    // executable memory across memory warnings indefinitely. Drop the cache eagerly here: any still-linked
    // CodeBlock holds its own ref to the BaselineJITCode (so we never free code that is still in use),
    // while a cache-only entry is freed as soon as its last ref goes away, synchronously here.
    // (Not when only code that nothing links against goes: what stays linked would recompile what it shares.)
    if (Options::useBaselineJITCodeSharing() && !which.contains(UnlinkedCodeToDelete::OnlyWithoutLinkedCode)) {
        auto clearUnlinkedBaselineCode = [] (HeapCell* cell, HeapCell::Kind) {
            static_cast<UnlinkedCodeBlock*>(cell)->m_unlinkedBaselineCode = nullptr;
        };
        for (auto* space : { m_unlinkedFunctionCodeBlockSpace.get(), m_unlinkedProgramCodeBlockSpace.get(), m_unlinkedEvalCodeBlockSpace.get(), m_unlinkedModuleProgramCodeBlockSpace.get() }) {
            if (space)
                space->forEachLiveCell(clearUnlinkedBaselineCode);
        }
    }
#endif
}

void Heap::deleteUnmarkedCompiledCode()
{
    m_jitStubRoutines->deleteUnmarkedJettisonedStubRoutines(vm());
}

// Baseline JIT code is cached on the UnlinkedCodeBlock (CodeBlock::setupWithUnlinkedBaselineCode) so a re-created
// CodeBlock can reuse it, but nothing ever releases that cache: once every CodeBlock that used it has died, the machine
// code stays for as long as the unlinked code does. Drop cache entries that no CodeBlock has used for a baseline TTL
// lease; a later warm-up simply compiles baseline again.
void Heap::releaseUnusedSharedBaselineCode()
{
#if ENABLE(JIT) && USE(BUN_JSC_ADDITIONS)
    if (!Options::useBaselineJITCodeSharing() || !Options::useExecutionCountForCodeBlockAging())
        return;
    MonotonicTime cutoff = m_currentGCStartTime - CodeBlock::timeToLive(JITType::BaselineJIT) * Options::codeBlockAgingLeaseMultiplier();
    // End phase: the world is stopped and allocation already is, so no HeapIterationScope.
    auto visit = [&] (HeapCell* cell, HeapCell::Kind) {
        auto& code = static_cast<UnlinkedCodeBlock*>(cell)->m_unlinkedBaselineCode;
        if (code && code->hasOneRef() && code->m_ownerWentAwayAt < cutoff)
            code = nullptr;
    };
    for (auto* space : { m_unlinkedFunctionCodeBlockSpace.get(), m_unlinkedProgramCodeBlockSpace.get(), m_unlinkedEvalCodeBlockSpace.get(), m_unlinkedModuleProgramCodeBlockSpace.get() }) {
        if (space)
            space->forEachLiveCell(visit);
    }
#endif
}

void Heap::addToRememberedSet(const JSCell* constCell)
{
    JSCell* cell = const_cast<JSCell*>(constCell);
    ASSERT(cell);
    // FIXME: Remember shared cells too. But the code below assumes the cell is marked only by this
    // heap's collections and that no other thread writes to it.
    ASSERT(cell->heap() == this);
    ASSERT(!Options::useConcurrentJIT() || !isCompilationThread());
    m_barriersExecuted++;
    if (m_mutatorShouldBeFenced) {
        WTF::loadLoadFence();
        if (!isMarked(cell)) {
            // During a full collection a store into an unmarked object that had surivived past
            // collections will manifest as a store to an unmarked PossiblyBlack object. If the
            // object gets marked at some time after this then it will go down the normal marking
            // path. So, we don't have to remember this object. We could return here. But we go
            // further and attempt to re-white the object.
            
            RELEASE_ASSERT(m_collectionScope && m_collectionScope.value() == CollectionScope::Full);
            
            if (cell->atomicCompareExchangeCellStateStrong(CellState::PossiblyBlack, CellState::DefinitelyWhite) == CellState::PossiblyBlack) {
                // Now we protect against this race:
                //
                //     1) Object starts out black + unmarked.
                //     --> We do isMarked here.
                //     2) Object is marked and greyed.
                //     3) Object is scanned and blacked.
                //     --> We do atomicCompareExchangeCellStateStrong here.
                //
                // In this case we would have made the object white again, even though it should
                // be black. This check lets us correct our mistake. This relies on the fact that
                // isMarked converges monotonically to true.
                if (isMarked(cell)) {
                    // It's difficult to work out whether the object should be grey or black at
                    // this point. We say black conservatively.
                    cell->setCellState(CellState::PossiblyBlack);
                }
                
                // Either way, we can return. Most likely, the object was not marked, and so the
                // object is now labeled white. This means that future barrier executions will not
                // fire. In the unlikely event that the object had become marked, we can still
                // return anyway, since we proved that the object was not marked at the time that
                // we executed this slow path.
            }
            
            return;
        }
    } else
        ASSERT(isMarked(cell));
    // It could be that the object was *just* marked. This means that the collector may set the
    // state to DefinitelyGrey and then to PossiblyOldOrBlack at any time. It's OK for us to
    // race with the collector here. If we win then this is accurate because the object _will_
    // get scanned again. If we lose then someone else will barrier the object again. That would
    // be unfortunate but not the end of the world.
    cell->setCellState(CellState::PossiblyGrey);
    m_mutatorMarkStack->append(cell);
}

void Heap::clearConcurrentRetainedDataIfPossible()
{

    // FIXME: It's weird that we drive the runloop in the middle of a JS stack. But a few places in WebCore testing/debugger code do that so clearing would otherwise be invalid there. This is technically not strong enough to catch any bad code but it seems to work for the testing/debugger code in question.
    if (vm().entryScope) [[unlikely]]
        return;

    // It wouldn't be safe to clear the list if it's possible to have a GCOwnedDataScope on the stack since
    // m_possiblyAccessedStringsFromConcurrentThreadsOrGCOwnedDataScope
    // is what's keeping the backing bytes alive.
    ASSERT(!m_topGCOwnedDataScope);

    if (!m_possiblyAccessedStringsFromConcurrentThreadsOrGCOwnedDataScope.size())
        return;

    // The mutator needs to be fenced while marking and marker threads can access StringImpl::costDuringGC so we have to keep the Impls alive.
    if (mutatorShouldBeFenced())
        return;
#if ENABLE(JIT)
    auto* worklist = JITWorklist::existingGlobalWorklistOrNull();
    // We need to make sure no JIT thread could be looking at one of our old strings. Any thread that starts after
    // this check will load the new StringImpl rather than the one in this list so we're safe to delete these as
    // long as none were running at the time of this check.
    if (!worklist || !worklist->totalOngoingCompilations()) {
#else
    {
#endif
        m_possiblyAccessedStringsFromConcurrentThreadsOrGCOwnedDataScope.clear();
    }
}

void Heap::sweepSynchronously()
{
    if (!Options::useGC()) [[unlikely]]
        return;

    MonotonicTime before { };
    if (Options::logGC()) [[unlikely]] {
        dataLog("Full sweep: ", capacity() / 1024, "kb ");
        before = MonotonicTime::now();
    }
    m_objectSpace.sweepBlocks();
    m_objectSpace.shrink();
#if BUSE(HARDENED_MALLOC)
    // Not all of them: when memory is short this runs after every collection. The rest is left to the timer that sweepBlocks() has stopped.
    m_objectSpace.retiredPages().releaseSurplus();
    if (!m_objectSpace.retiredPages().isEmpty())
        m_sweeper->startSweeping(*this);
#endif
    // collectNow() can get here after the mutator, conducting, has already begun the next collection.
    // trimPooledWeakBlocksAfterMarking() trims the pool once those markers stop.
    if (!m_objectSpace.isMarking()) {
        Locker locker { m_weakBlockLock };
        destroyAllPooledWeakBlocks();
    }
#if ENABLE(WEBASSEMBLY)
    Wasm::TypeInformation::cleanupIfRequested();
#endif
    if (Options::logGC()) [[unlikely]] {
        MonotonicTime after = MonotonicTime::now();
        dataLog("=> ", capacity() / 1024, "kb, ", (after - before).milliseconds(), "ms");
    }
}

#if USE(BUN_JSC_ADDITIONS)

// Reads stack memory across frames, like ConservativeRoots::genericAddSpan.
template<typename Func>
SUPPRESS_ASAN static void forEachWordInSpanConservatively(void* begin, void* end, const Func& func)
{
    if (begin > end)
        std::swap(begin, end);
    auto* word = std::bit_cast<uintptr_t*>(WTF::roundUpToMultipleOf<sizeof(uintptr_t)>(std::bit_cast<uintptr_t>(begin)));
    for (; word + 1 <= std::bit_cast<uintptr_t*>(end); ++word) {
        uintptr_t value = *word;
        func(std::bit_cast<uintptr_t>(removeArrayPtrTag(std::bit_cast<void*>(value))));
    }
}

// A block's CanAllocate bit is written by the holder of its inUse bit (see BlockDirectory::m_bits). Returns what the bit
// was. A block somebody else holds is left alone: it is not handed out from this bit while it is held.
static bool exchangeCanAllocate(MarkedBlock::Handle& handle, bool value)
{
    BlockDirectory* directory = handle.directory();
    size_t index = handle.index();
    Locker locker { directory->bitvectorLock().mutate() };
    if (!directory->claimInUse(index))
        return false;
    directory->assertInUse(index);
    bool couldAllocate = directory->isCanAllocate(index);
    directory->setIsCanAllocate(index, value);
    directory->releaseInUse(index);
    return couldAllocate;
}

// The live cells of a block that no allocator is in the middle of (no valid newlyAllocated bits): all of them if the block
// is allocated, otherwise the marked ones. This is MarkedBlock::Handle::isLive() outside of
// marking, decided once per block instead of once per cell.
template<typename Func>
static void forEachLiveCellOfSettledBlock(MarkedBlock::Handle& handle, const Func& func)
{
    ASSERT(!handle.block().hasAnyNewlyAllocated());
    if (handle.isAllocated()) {
        char* cell = std::bit_cast<char*>(handle.start());
        char* end = std::bit_cast<char*>(handle.end());
        for (; cell + handle.cellSize() <= end; cell += handle.cellSize()) {
#if ASAN_ENABLED
            if (handle.isRedZoneCell(cell))
                continue;
#endif
            func(std::bit_cast<HeapCell*>(cell));
        }
        return;
    }
    handle.forEachMarkedCell([&](size_t, HeapCell* cell, HeapCell::Kind) {
        func(cell);
        return IterationStatus::Continue;
    });
}

static size_t liveCellCountOfSettledBlock(MarkedBlock::Handle& handle)
{
    ASSERT(!handle.block().hasAnyNewlyAllocated());
    size_t result;
    if (handle.isAllocated()) {
        result = handle.cellsPerBlock();
#if ASAN_ENABLED
        if (MarkedBlock::Handle::hasRedZoneCells())
            result = (result + 1) / 2;
#endif
    } else if (handle.block().areMarksStale())
        result = 0;
    else
        result = handle.block().markCount();
#if ASSERT_ENABLED
    size_t slowCount = 0;
    handle.forEachLiveCell([&](size_t, HeapCell*, HeapCell::Kind) {
        slowCount++;
        return IterationStatus::Continue;
    });
    ASSERT(slowCount == result);
#endif
    return result;
}

// Where the out-of-line storage of an object begins, if Heap::evacuateSparseAuxiliaryBlocks may move it: it is a cell of a
// MarkedBlock of the Auxiliary subspace. Null for an object without storage, for copy-on-write storage (a JSCellButterfly,
// possibly shared) and for storage that is a precise allocation.
static void* baseOfMovableStorage(JSObject* object)
{
    Butterfly* butterfly = object->butterfly();
    if (!butterfly || isCopyOnWrite(object->indexingMode()))
        return nullptr;
    void* base = butterfly->base(object->structure());
    if (PreciseAllocation::isPreciseAllocation(static_cast<HeapCell*>(base)))
        return nullptr;
    return base;
}

// Null if Heap::evacuateSparseAuxiliaryBlocks can run now. None of this is an error on the caller's part.
ASCIILiteral Heap::reasonNotToEvacuateAuxiliaryBlocksNow()
{
    VM& vm = this->vm();
    if (!Options::useGC())
        return "the collector is off"_s;
#if ENABLE(C_LOOP)
    return "the CLoop stack is not scanned"_s;
#endif
    if (!vm.currentThreadIsHoldingAPILock())
        return "the caller does not hold the API lock"_s;
    if (!hasAccess())
        return "the caller has released heap access"_s;
    if (!m_isSafeToCollect || m_isShuttingDown)
        return "the heap is not ready for collections"_s;
    if (m_collectionScope || worldIsStopped() || m_mutatorState != MutatorState::Running)
        return "a collection is in progress"_s;
    if (m_objectSpace.isIterating())
        return "the heap is being iterated"_s;
    // Taking the PreventCollectionScope waits for the collector, which can mean collecting right here.
    if (isDeferred())
        return "collection is deferred"_s;
    // preventCollection() does not nest. (This is also what stops the allocations made by an evacuation from starting another.)
    if (m_isCollectionPrevented)
        return "collection is prevented by the caller"_s;
    {
        // Only this thread's stack is looked at.
        Locker locker { m_machineThreads->getLock() };
        if (m_machineThreads->threads(locker).size() > 1)
            return "more than one thread is registered with the VM"_s;
    }
    return { };
}

// A butterfly is the one kind of GC memory with exactly one pointer to it that the collector knows how to find: the
// m_butterfly of its object. So a butterfly can be moved without a moving collector, provided nothing else holds a raw
// pointer to it at that moment. Raw butterfly pointers exist in machine registers and on the machine stack of code that
// runs on behalf of this VM (JIT code hoists the load, C++ keeps Butterfly* locals across calls that can collect), in
// active DFG scratch buffers and OSR exit side state, and in the copies of machine stack that a suspended JSPI
// computation keeps (PinballCompletion): everything the collector itself scans conservatively. Generated code, inline
// caches and profiles hold offsets and cells, suspended generators hold JSValues, compiler threads are parked at a
// safepoint while cells move, the collector is not running. A cell of a candidate block that any such word points into,
// or up to sizeof(IndexingHeader) past (the butterfly pointer of an object without indexed storage is that far beyond the
// end of its allocation), is left where it is, and so is its block. The arithmetic is ConservativeRoots::genericAddPointer's.
// Pointers into the storage are what matters, but the storage of an object that such a word refers to stays as well
// (objects in MarkedBlocks and in precise allocations alike): code that has the object at hand may hold a pointer derived
// from its butterfly that no longer points into the allocation.
//
// Not moved: what is not the butterfly of exactly one JSObject (property name enumerator buffers, ScopedArguments
// overflow storage, StructureChain vectors: they keep their whole block in place), copy-on-write storage (a cell in
// another subspace), precise allocations, the blocks allocators are in the middle of, blocks that are not sparse, and
// size classes where moving would not free a block.
//
// The copy is installed with JSObject::setButterfly, i.e. the ordinary barrier: the owner goes to the remembered set and
// the next collection marks the new storage through it, as it does when an old array grows. The old copy stays marked
// and untouched until the next full collection finds it unreferenced.
Heap::AuxiliaryEvacuationResult Heap::evacuateSparseAuxiliaryBlocks(double maximumOccupancy)
{
    AuxiliaryEvacuationResult result;
    VM& vm = this->vm();
    bool isTesting = Options::evacuateAuxiliaryBlocksAfterEveryFullCollection();
    MonotonicTime before = MonotonicTime::now();
    auto finish = [&] {
        result.duration = MonotonicTime::now() - before;
        if (result.skipped)
            dataLogLnIf(Options::logGC(), "[no evacuation of sparse Auxiliary blocks: ", result.skipped, "]");
        else
            dataLogLnIf(Options::logGC(), "[evacuated ", result.evacuatedBlocks, " of ", result.candidateBlocks, " sparse Auxiliary blocks: ", result.movedCells, " cells, ", result.movedBytes / KB, " KB; pinned ", result.pinnedCells, ", without a single owner ", result.cellsWithoutSingleOwner, "; ", result.duration.milliseconds(), " ms]");
        return result;
    };

    result.skipped = reasonNotToEvacuateAuxiliaryBlocksNow();
    if (result.skipped)
        return finish();
    // The old copies of what the last call moved are still marked: they would only get in the way.
    if (m_lastAuxiliaryEvacuationVersion == m_objectSpace.markingVersion()) {
        result.skipped = "no full collection since the last evacuation"_s;
        return finish();
    }
    if (!(maximumOccupancy > 0))
        maximumOccupancy = 0;
    maximumOccupancy = std::min(maximumOccupancy, 1.0);

    PreventCollectionScope preventCollection(*this);
    DeferGCForAWhile deferGC(vm);

    struct Candidate {
        MarkedBlock::Handle* handle { nullptr };
        size_t liveBytes { 0 };
        bool couldAllocate { false };
        bool isEvacuated { false };
    };
    struct Claim {
        JSObject* owner { nullptr };
        unsigned count { 0 };
    };
    Vector<Candidate> candidates;
    HashSet<MarkedBlock*> candidateBlocks;
    HashSet<HeapCell*> pinned;
    HashSet<HeapCell*> cellsOnStack;
    HashMap<HeapCell*, Claim> claims;

    // A candidate that is not evacuated in the end hands out its free cells again.
    auto restoreCandidates = makeScopeExit([&] {
        for (Candidate& candidate : candidates) {
            if (candidate.isEvacuated || !candidate.couldAllocate)
                continue;
            exchangeCanAllocate(*candidate.handle, true);
        }
    });

    {
        HeapIterationScope iterationScope(*this);

        size_t maximumLiveBytes = static_cast<size_t>(maximumOccupancy * MarkedBlock::payloadSize);
        auxiliarySpace.forEachDirectory([&](BlockDirectory& directory) {
            size_t firstCandidate = candidates.size();
            size_t liveBytes = 0;
            directory.forEachBlock([&](MarkedBlock::Handle* handle) {
                // A block an allocator was in the middle of goes back to that allocator when iteration ends.
                if (handle->block().hasAnyNewlyAllocated())
                    return;
                size_t liveBytesInBlock = liveCellCountOfSettledBlock(*handle) * handle->cellSize();
                if (!liveBytesInBlock || liveBytesInBlock > maximumLiveBytes)
                    return;
                candidates.append({ handle, liveBytesInBlock, false, false });
                liveBytes += liveBytesInBlock;
            });
            size_t count = candidates.size() - firstCandidate;
            if (!count || isTesting)
                return;
            // Moving has to free at least one block of this size class, or the next call finds the block that this one
            // filled half sparse again, and so on for ever.
            size_t bytesPerBlock = directory.cellSize() * (MarkedBlock::payloadSize / directory.cellSize());
            size_t blocksNeeded = (liveBytes + bytesPerBlock - 1) / bytesPerBlock;
            if (count < 2 || blocksNeeded >= count)
                candidates.shrink(firstCandidate);
        });
        result.candidateBlocks = candidates.size();
        if (candidates.isEmpty())
            return finish();
        for (Candidate& candidate : candidates)
            candidateBlocks.add(&candidate.handle->block());

        // Objects in precise allocations (large ones, and the first few cells of every IsoSubspace), by address.
        Vector<std::pair<uintptr_t, PreciseAllocation*>> preciseObjects;
        for (PreciseAllocation* allocation : m_objectSpace.preciseAllocations()) {
            if (isJSCellKind(allocation->attributes().cellKind))
                preciseObjects.append({ std::bit_cast<uintptr_t>(allocation->cell()), allocation });
        }
        std::ranges::sort(preciseObjects, { }, &std::pair<uintptr_t, PreciseAllocation*>::first);

        const auto& allBlocks = m_objectSpace.blocks().set();
        auto pinIfInCandidate = [&](uintptr_t address) {
            MarkedBlock* block = MarkedBlock::blockFor(std::bit_cast<void*>(address));
            if (!candidateBlocks.contains(block))
                return;
            MarkedBlock::Handle& handle = block->handle();
            if (!handle.contains(std::bit_cast<void*>(address)))
                return;
            pinned.add(static_cast<HeapCell*>(handle.cellAlign(std::bit_cast<void*>(address))));
        };
        auto noteCellOnStack = [&](uintptr_t address) {
            if (!preciseObjects.isEmpty() && address >= preciseObjects.first().first) {
                auto iterator = std::ranges::upper_bound(preciseObjects, address, { }, &std::pair<uintptr_t, PreciseAllocation*>::first);
                PreciseAllocation* allocation = (iterator - 1)->second;
                // One past the end included: that keeps a precise allocation alive (ConservativeRoots::genericAddPointer).
                if (address - (iterator - 1)->first <= allocation->cellSize()) {
                    cellsOnStack.add(allocation->cell());
                    return;
                }
            }
            MarkedBlock* block = MarkedBlock::blockFor(std::bit_cast<void*>(address));
            if (!allBlocks.contains(block))
                return;
            MarkedBlock::Handle& handle = block->handle();
            if (isJSCellKind(handle.cellKind()) && handle.contains(std::bit_cast<void*>(address)))
                cellsOnStack.add(static_cast<HeapCell*>(handle.cellAlign(std::bit_cast<void*>(address))));
        };
        auto scanSpan = [&](void* begin, void* end) {
            forEachWordInSpanConservatively(begin, end, [&](uintptr_t value) {
                if (value < 2 * MarkedBlock::blockSize)
                    return;
                // Into the allocation; or at its end or up to sizeof(IndexingHeader) past it.
                pinIfInCandidate(value);
                pinIfInCandidate(value - sizeof(IndexingHeader) - 1);
                noteCellOnStack(value);
            });
        };
        auto scanThreadState = [&](CurrentThreadState& state) {
            scanSpan(state.registerState, state.registerState + 1);
            scanSpan(state.stackTop, state.stackOrigin);
        };
        callWithCurrentThreadState(scanThreadState);
#if ENABLE(DFG_JIT)
        vm.forEachConservativelyScannedBuffer(scanSpan);
#endif
#if ENABLE(WEBASSEMBLY)
        if (IsoSubspace* pinballCompletions = m_pinballCompletionSpace.get()) {
            pinballCompletions->forEachLiveCell([&](HeapCell* cell, HeapCell::Kind) {
                auto* pinball = uncheckedDowncast<PinballCompletion>(static_cast<JSCell*>(cell));
                for (auto& slice : pinball->slices()) {
                    std::span<Register> slots = slice->slots();
                    scanSpan(slots.data(), slots.data() + slots.size());
                }
                scanSpan(pinball->calleeSaves(), pinball->calleeSaves() + NUMBER_OF_CALLEE_SAVES_REGISTERS);
            });
        }
#endif

        // Who owns what in the candidate blocks.
        auto noteObject = [&](JSCell* cell) {
            if (!cell->isObject())
                return;
            JSObject* object = asObject(cell);
            void* base = baseOfMovableStorage(object);
            if (!base)
                return;
            MarkedBlock* block = MarkedBlock::blockFor(base);
            if (!candidateBlocks.contains(block))
                return;
            HeapCell* storage = static_cast<HeapCell*>(block->handle().cellAlign(base));
            Claim& claim = claims.add(storage, Claim { }).iterator->value;
            claim.owner = object;
            claim.count++;
            if (cellsOnStack.contains(cell))
                pinned.add(storage);
        };
        m_objectSpace.forEachBlock([&](MarkedBlock::Handle* handle) {
            if (!isJSCellKind(handle->cellKind()))
                return;
            if (handle->block().hasAnyNewlyAllocated()) {
                handle->forEachLiveCell([&](size_t, HeapCell* cell, HeapCell::Kind) {
                    noteObject(static_cast<JSCell*>(cell));
                    return IterationStatus::Continue;
                });
                return;
            }
            forEachLiveCellOfSettledBlock(*handle, [&](HeapCell* cell) {
                noteObject(static_cast<JSCell*>(cell));
            });
        });
        for (auto& [address, allocation] : preciseObjects) {
            if (allocation->isLive())
                noteObject(static_cast<JSCell*>(allocation->cell()));
        }

        result.pinnedCells = pinned.size();

        // What is about to be emptied is not where the copies go.
        for (Candidate& candidate : candidates)
            candidate.couldAllocate = exchangeCanAllocate(*candidate.handle, false);
    }

    // Compiler threads read the butterflies of constant objects. At a safepoint, which is where this parks them, they hold cells only.
    bool didSuspendCompilerThreads = m_collector->suspendCompilerThreads();
    auto resumeCompilerThreadsOnExit = makeScopeExit([&] {
        if (didSuspendCompilerThreads)
            m_collector->resumeCompilerThreads();
    });

    Vector<HeapCell*> evacuatedCells;
    for (Candidate& candidate : candidates) {
        MarkedBlock::Handle& handle = *candidate.handle;
        // No inline capacity: the scan above reads this frame, and would pin what the last sweep left in the unwritten buffer.
        Vector<std::pair<HeapCell*, JSObject*>> toMove;
        bool canEvacuate = true;
        forEachLiveCellOfSettledBlock(handle, [&](HeapCell* cell) {
            auto iterator = claims.find(cell);
            if (iterator == claims.end() || iterator->value.count != 1) {
                result.cellsWithoutSingleOwner++;
                canEvacuate = false;
            } else if (pinned.contains(cell))
                canEvacuate = false;
            else
                toMove.append({ cell, iterator->value.owner });
        });
        if (!canEvacuate || toMove.isEmpty())
            continue;

        size_t cellSize = handle.cellSize();
        Allocator allocator = auxiliarySpace.allocatorFor(cellSize, AllocatorForMode::EnsureAllocator);
        bool ranOutOfMemory = false;
        for (auto [oldCell, owner] : toMove) {
            void* newCell = allocator.allocate(*this, cellSize, nullptr, AllocationFailureMode::ReturnNull);
            if (!newCell) {
                ranOutOfMemory = true;
                break;
            }
            RELEASE_ASSERT(!candidateBlocks.contains(MarkedBlock::blockFor(newCell)));
            RELEASE_ASSERT(MarkedBlock::blockFor(newCell)->handle().cellSize() == cellSize);
            Butterfly* oldButterfly = owner->butterfly();
            memcpySpan(unsafeMakeSpan(static_cast<uint8_t*>(newCell), cellSize), unsafeMakeSpan(std::bit_cast<const uint8_t*>(oldCell), cellSize));
            owner->setButterfly(vm, std::bit_cast<Butterfly*>(std::bit_cast<char*>(oldButterfly) + (std::bit_cast<char*>(newCell) - std::bit_cast<char*>(oldCell))));
            if (isTesting) [[unlikely]] {
                // As a JSValue this is a cell at an address that is never mapped; as a length it is out of bounds.
                for (uint64_t* word = std::bit_cast<uint64_t*>(oldCell); word < std::bit_cast<uint64_t*>(std::bit_cast<char*>(oldCell) + cellSize); ++word)
                    *word = 0xbadbeef0;
                evacuatedCells.append(oldCell);
            }
            result.movedCells++;
            result.movedBytes += cellSize;
        }
        if (ranOutOfMemory)
            break;
        candidate.isEvacuated = true;
        result.evacuatedBlocks++;
    }
    if (result.movedCells)
        m_lastAuxiliaryEvacuationVersion = m_objectSpace.markingVersion();

    if (isTesting) [[unlikely]] {
        HashSet<HeapCell*> evacuated;
        for (HeapCell* cell : evacuatedCells)
            evacuated.add(cell);
        HeapIterationScope iterationScope(*this);
        m_objectSpace.forEachLiveCell(iterationScope, [&](HeapCell* heapCell, HeapCell::Kind kind) {
            if (!isJSCellKind(kind) || !static_cast<JSCell*>(heapCell)->isObject())
                return IterationStatus::Continue;
            void* base = baseOfMovableStorage(asObject(static_cast<JSCell*>(heapCell)));
            if (!base)
                return IterationStatus::Continue;
            MarkedBlock::Handle& handle = MarkedBlock::blockFor(base)->handle();
            HeapCell* storage = static_cast<HeapCell*>(handle.cellAlign(base));
            RELEASE_ASSERT(!evacuated.contains(storage));
            RELEASE_ASSERT(handle.isLive(storage));
            return IterationStatus::Continue;
        });
    }

    return finish();
}

// Testing (evacuateAuxiliaryBlocksAfterEveryFullCollection): called by the allocation slow path (where that has no
// GCDeferralContext) once a full collection has finished, i.e. under whatever frames the mutator has on its stack at that
// allocation: compiled code and natives in the middle of an allocation, with storage pointers in registers and spill slots.
// Not called where a synchronous collection (gc()) returns to its caller: once cells have moved nothing moves again before
// the next full collection, so an evacuation there would take the place of the one under those frames.
void Heap::evacuateAuxiliaryBlocksIfDue()
{
    if (!m_auxiliaryEvacuationIsDue || reasonNotToEvacuateAuxiliaryBlocksNow())
        return;
    m_auxiliaryEvacuationIsDue = false;
    evacuateSparseAuxiliaryBlocks(1);
}

#endif // USE(BUN_JSC_ADDITIONS)

void Heap::collect(Synchronousness synchronousness, GCRequest request)
{
    if (!Options::useGC()) [[unlikely]]
        return;

    if constexpr (validateDFGDoesGC)
        vm().verifyCanGC();

    if (!m_isSafeToCollect)
        return;

    ASSERT(vm().currentThreadIsHoldingAPILock());
    assertIsAccessHolder();

    // A synchronous request needs a collection that starts after it; an asynchronous one doesn't.
    if (synchronousness == Async && m_collector->isSubsumedByQueuedRequest(request))
        return;

    stopIfNecessary();

    GCRequest::Ticket ticket = m_collector->requestCollection(*this, request);
    if (synchronousness == Sync)
        waitForCollection(ticket);
}

void Heap::collectNow(Synchronousness synchronousness, GCRequest request)
{
    if (!Options::useGC()) [[unlikely]]
        return;

    if constexpr (validateDFGDoesGC)
        vm().verifyCanGC();

    assertIsAccessHolder();

    switch (synchronousness) {
    case Async: {
        collectAsync(request);
        stopIfNecessary();
        return;
    }
        
    case Sync: {
        collectSync(request);
        
        DeferGCForAWhile deferGC(vm());
        if (Options::useImmortalObjects()) [[unlikely]]
            sweeper().stopSweeping();
        
        bool alreadySweptInCollectSync = shouldSweepSynchronously();
        if (!alreadySweptInCollectSync) {
            dataLogIf(Options::logGC(), "[GC<", RawPointer(this), ">: ");
            sweepSynchronously();
            dataLogIf(Options::logGC(), "]\n");
        }
        m_objectSpace.assertNoUnswept();
#if BUSE(HARDENED_MALLOC)
        m_objectSpace.retiredPages().releaseAll();
#endif
        return;
    } }
    RELEASE_ASSERT_NOT_REACHED();
}

void Heap::collectAsync(GCRequest request)
{
    collect(Async, request);
}

void Heap::collectSync(GCRequest request)
{
    collect(Sync, request);
}

ALWAYS_INLINE int asInt(CollectorPhase phase)
{
    return static_cast<int>(phase);
}

void Heap::checkConn(GCConductor conn)
{
    unsigned worldState = m_worldState.load();
    switch (conn) {
    case GCConductor::Mutator:
        RELEASE_ASSERT(worldState & mutatorHasConnBit, worldState, asInt(m_collector->m_lastPhase), asInt(m_collector->m_currentPhase), asInt(m_collector->m_nextPhase), vm().identifier().toUInt64(), vm().isEntered());
        return;
    case GCConductor::Collector:
        RELEASE_ASSERT(!(worldState & mutatorHasConnBit), worldState, asInt(m_collector->m_lastPhase), asInt(m_collector->m_currentPhase), asInt(m_collector->m_nextPhase), vm().identifier().toUInt64(), vm().isEntered());
        return;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

void Heap::stopThePeriphery()
{
    RELEASE_ASSERT(!m_worldIsStopped);
    
    if (m_mutatorHadAccessSinceLastStop)
        m_mutatorExecutionVersion++;
    
    m_mutatorHadAccessSinceLastStop = false;

    m_worldIsStopped = true;

    if (auto* shadowChicken = vm().shadowChicken()) {
        bool isDebugging = Options::alwaysUseShadowChicken();
        vm().forEachDebugger([&] (Debugger& debugger) {
            isDebugging |= debugger.isAttached() || debugger.isPaused(); // It can still read its frames if it detaches in a pause.
        });
        // Functions that were compiled for a debugger go on logging after it has detached. Nobody reads that, and the
        // log and the shadow stack would keep the scopes of functions that have returned alive.
        if (isDebugging)
            shadowChicken->update(vm(), vm().topCallFrame);
        else
            shadowChicken->reset();
    }

    m_objectSpace.stopAllocating();
}

void Heap::resumeThePeriphery()
{
    // Calling resumeAllocating does the Right Thing depending on whether this is the end of a
    // collection cycle or this is just a concurrent phase within a collection cycle:
    // - At end of collection cycle: it's a no-op because prepareForAllocation already cleared the
    //   last active block.
    // - During collection cycle: it reinstates the last active block.
    m_objectSpace.resumeAllocating();

    m_barriersExecuted = 0;

    RELEASE_ASSERT(m_worldIsStopped);
    m_worldIsStopped = false;
}

bool Heap::stopTheMutator()
{
    m_collector->assertIsCollectorThread();
    for (;;) {
        unsigned oldState = m_worldState.load();
        // Only called by the collector thread when it is conducting.
        RELEASE_ASSERT(!(oldState & mutatorHasConnBit));

        if (oldState & stoppedBit) {
            RELEASE_ASSERT(!(oldState & hasAccessBit));
            RELEASE_ASSERT(!(oldState & mutatorWaitingBit));
            return true;
        }

        if (!(oldState & hasAccessBit)) {
            RELEASE_ASSERT(!(oldState & mutatorWaitingBit));
            // We can stop the world instantly.
            if (m_worldState.compareExchangeWeak(oldState, oldState | stoppedBit))
                return true;
            continue;
        }
        
        // Transfer the conn to the mutator and bail.
        RELEASE_ASSERT(oldState & hasAccessBit);
        RELEASE_ASSERT(!(oldState & stoppedBit));
        unsigned newState = (oldState | mutatorHasConnBit) & ~mutatorWaitingBit;
        if (m_worldState.compareExchangeWeak(oldState, newState)) {
            dataLogLnIf(HeapInternal::verbose, "Handed off the conn.");
            m_stopIfNecessaryTimer->scheduleSoon();
            ParkingLot::unparkAll(&m_worldState);
            return false;
        }
    }
}

NEVER_INLINE void Heap::resumeTheMutator()
{
    m_collector->assertIsCollectorThread();
    dataLogLnIf(HeapInternal::verbose, "Resuming the mutator.");
    for (;;) {
        unsigned oldState = m_worldState.load();
        // Only called by the collector thread when it is conducting, after it stopped the mutator.
        RELEASE_ASSERT(oldState & stoppedBit, oldState);
        RELEASE_ASSERT(!(oldState & hasAccessBit), oldState);
        RELEASE_ASSERT(!(oldState & mutatorHasConnBit), oldState);
        RELEASE_ASSERT(!(oldState & mutatorWaitingBit), oldState);

        if (m_worldState.compareExchangeWeak(oldState, oldState & ~stoppedBit)) {
            dataLogLnIf(HeapInternal::verbose, "CASing and returning.");
            ParkingLot::unparkAll(&m_worldState);
            return;
        }
    }
}

void Heap::stopIfNecessarySlow()
{
    if constexpr (validateDFGDoesGC)
        vm().verifyCanGC();

    assertIsAccessHolder();
    stopIfNecessarySlow(m_worldState.load());
}

void Heap::stopIfNecessarySlow(unsigned oldState)
{
    if constexpr (validateDFGDoesGC)
        vm().verifyCanGC();

    // RELEASE_ASSERT(oldState & hasAccessBit, oldState);
    // RELEASE_ASSERT(!(oldState & stoppedBit), oldState);
    // Bun: with the two assertions above off, a caller may have no heap access. For it the epilogue can be pending, and
    // its next acquireAccess() runs it.
    RELEASE_ASSERT(!(oldState & needCollectionEpilogueBit) || !(oldState & hasAccessBit), oldState);

    // FIXME: When entering the concurrent phase, we could arrange for this branch not to fire, and then
    // have the SlotVisitor do things to the m_worldState to make this branch fire again. That would
    // prevent us from polling this so much. Ideally, stopIfNecessary would ignore the mutatorHasConnBit
    // and there would be some other bit indicating whether we were in some GC phase other than the
    // NotRunning or Concurrent ones.
    if ((oldState & mutatorHasConnBit) && !(Options::runsCompiledImage() && m_collector->isNotRunning())) {
        // Bun: a caller without heap access runs an epilogue that is pending before it conducts, as it did when this
        // function began with handleNeedCollectionEpilogue(): the Collector asserts that none is pending.
        bool hasAccess = oldState & hasAccessBit;
        if (!hasAccess) [[unlikely]]
            handleNeedCollectionEpilogue();
        collectInMutatorThread();

        // Conducting leaves the mutator with heap access, and resuming the world ran any epilogue.
        unsigned state = m_worldState.load();
        if (hasAccess) [[likely]] {
            RELEASE_ASSERT(state & hasAccessBit, state);
            RELEASE_ASSERT(!(state & stoppedBit), state);
        }
        RELEASE_ASSERT(!(state & needCollectionEpilogueBit), state);
        m_mutatorHadAccessSinceLastStop = true;
    }
}

NEVER_INLINE void Heap::collectInMutatorThread()
{
    CollectingScope collectingScope(*this);
    m_collector->collectInMutatorThread(*this);
}

NEVER_INLINE void Heap::collectInMutatorThreadUntilDone()
{
    SetForScope marksInConcurrentPhase { m_collector->m_conductorMarksInConcurrentPhase, true };
    collectInMutatorThread();
    // As where stopIfNecessarySlow() conducts: stopThePeriphery() cleared this, and the mutator resumes with heap access.
    m_mutatorHadAccessSinceLastStop = true;
}

// Kept out of line so waitForCollector's frame has no rarely written slots. When the mutator runs the collection itself it does so
// below that frame and never parks, and a stale copy of a pointer left in such a slot keeps its object alive.
static NEVER_INLINE void parkWhileWorldStateIs(Atomic<unsigned>& worldState, unsigned expected)
{
    ParkingLot::compareAndPark(&worldState, expected);
}

void Heap::waitForCollector(NOESCAPE const ConstInvocable<bool()> auto& isDone)
{
    for (;;) {
        // Set the waiting bit before checking, so that if what we wait for completes after the check, the Collector
        // always sees that we're waiting, and clears the bit and wakes us.
        setMutatorWaiting();
        bool done = isDone();
        if (done)
            clearMutatorWaiting();

        // We hold access, so the collector cannot stop us. If it handed us the conn, we must run the phase ourselves.
        unsigned oldState = m_worldState.load();
        stopIfNecessarySlow(oldState);

        // Give the conn back so the collector thread can carry the collection forward, since we won't poll while parked.
        // FIXME: Could conduct the whole collection here instead, since this thread has nothing else to do.
        if (!Options::runsCompiledImage())
            relinquishConn();
        else if (relinquishConn(oldState))
            continue;
        else if (!done && (oldState & mutatorHasConnBit)) [[unlikely]] {
            // There is no thread to take the conn.
            collectInMutatorThreadUntilDone();
            continue;
        }

        if (done)
            return;

        // Park only if the waiting bit is still set. The Collector clears it before unparking, so we cannot miss the unpark.
        parkWhileWorldStateIs(m_worldState, oldState | mutatorWaitingBit);
    }
}

void Heap::acquireAccessSlow()
{
    for (;;) {
        unsigned oldState = m_worldState.load();
        RELEASE_ASSERT(!(oldState & hasAccessBit), oldState);
        RELEASE_ASSERT(!(oldState & mutatorHasConnBit), oldState);
        RELEASE_ASSERT(!(oldState & mutatorWaitingBit), oldState);

        if (oldState & stoppedBit) {
            if (HeapInternal::verboseStop) {
                dataLogLn("Stopping in acquireAccess!");
                WTFReportBacktrace();
            }
            // Wait until we're not stopped anymore.
            ParkingLot::compareAndPark(&m_worldState, oldState);
            continue;
        }
        
        RELEASE_ASSERT(!(oldState & stoppedBit));
        unsigned newState = oldState | hasAccessBit;
        if (m_worldState.compareExchangeWeak(oldState, newState)) {
            noteAccessAcquired();
            assertIsAccessHolder();
            handleNeedCollectionEpilogue();
            stopIfNecessary();
            return;
        }
    }
}

void Heap::releaseAccessSlow()
{
    for (;;) {
        unsigned oldState = m_worldState.load();
        RELEASE_ASSERT(oldState & hasAccessBit, oldState);
        RELEASE_ASSERT(!(oldState & stoppedBit), oldState);
        RELEASE_ASSERT(!(oldState & mutatorWaitingBit), oldState);
        RELEASE_ASSERT(!(oldState & needCollectionEpilogueBit), oldState);

        if ((oldState & mutatorHasConnBit) && !m_collector->tryEnsureThreadForWork()) [[unlikely]] {
            // releaseAccess() has noted that this thread gave its access up. It still has it, and conducts with it.
            noteAccessAcquired();
            assertIsAccessHolder();
            collectInMutatorThreadUntilDone();
            noteAccessReleased();
            continue;
        }

        unsigned newState = oldState & ~(hasAccessBit | mutatorHasConnBit);

        if ((oldState & mutatorHasConnBit)
            && m_collector->m_nextPhase != m_collector->m_currentPhase) {
            // This means that the collector thread had given us the conn so that we would do something
            // for it. Stop ourselves as we release access. This ensures that acquireAccess blocks. In
            // the meantime, since we're handing the conn over, the collector will be awoken and it is
            // sure to have work to do.
            newState |= stoppedBit;
        }

        if (m_worldState.compareExchangeWeak(oldState, newState)) {
            if (oldState & mutatorHasConnBit)
                finishRelinquishingConn();
            return;
        }
    }
}

bool Heap::relinquishConn(unsigned oldState)
{
    RELEASE_ASSERT(oldState & hasAccessBit);
    RELEASE_ASSERT(!(oldState & stoppedBit));
    
    if (!(oldState & mutatorHasConnBit))
        return false; // Done.

    if (!m_collector->tryEnsureThreadForWork()) [[unlikely]]
        return false;
    
    if (!m_worldState.compareExchangeWeak(oldState, oldState & ~mutatorHasConnBit))
        return true; // Loop around.
    
    finishRelinquishingConn();
    return true;
}

// Out of line for the same reason: the Locker of Collector::didRelinquishConn() would be two more such slots.
NEVER_INLINE void Heap::finishRelinquishingConn()
{
    dataLogLnIf(HeapInternal::verbose, "Relinquished the conn.");

    sanitizeStackForVM(vm());

    m_collector->didRelinquishConn();
}

void Heap::relinquishConn()
{
    while (relinquishConn(m_worldState.load())) { }
}

// The epilogue clears VM caches that hold cells marking did not keep alive, so a mutator runs it before returning from
// the heap. It also finishes the collection's own bookkeeping, which the heap's next collection would overwrite, so it
// must run before the next collection begins.
NEVER_INLINE bool Heap::handleNeedCollectionEpilogue(unsigned oldState)
{
    // RELEASE_ASSERT(oldState & hasAccessBit);
    // RELEASE_ASSERT(!(oldState & stoppedBit));
    
    if (!(oldState & needCollectionEpilogueBit))
        return false;
    if (m_worldState.compareExchangeWeak(oldState, oldState & ~needCollectionEpilogueBit)) {
        runCollectionEpilogue();
        // Wake the collector thread if it is waiting for the epilogue to run.
        ParkingLot::unparkAll(&m_worldState);
        return true;
    }
    return true;
}

void Heap::handleNeedCollectionEpilogue()
{
    while (handleNeedCollectionEpilogue(m_worldState.load())) { }
}

void Heap::setNeedCollectionEpilogue()
{
    unsigned oldState = m_worldState.exchangeOr(needCollectionEpilogueBit);
    // Only End sets this, once per collection, while the mutator is stopped or conducting.
    ASSERT(isInPhase(CollectorPhase::End));
    RELEASE_ASSERT(!(oldState & needCollectionEpilogueBit), oldState);
    RELEASE_ASSERT((oldState & stoppedBit) || (oldState & mutatorHasConnBit), oldState);
    m_stopIfNecessaryTimer->scheduleSoon();
}

void Heap::waitWhileNeedCollectionEpilogue()
{
    m_collector->assertIsCollectorThread();
    for (;;) {
        unsigned oldState = m_worldState.load();
        if (!(oldState & needCollectionEpilogueBit)) {
            // The mutator clears the bit just before running the epilogue, so the epilogue may still be running.
            // Returning is still safe: the mutator holds access while it runs, so stopTheMutator() hands it the conn
            // instead of stopping it, and the mutator conducts only once the epilogue has finished.
            return;
        }
        ParkingLot::compareAndPark(&m_worldState, oldState);
    }
}

void Heap::setMutatorWaiting()
{
    unsigned oldState = m_worldState.exchangeOr(mutatorWaitingBit);
    RELEASE_ASSERT(oldState & hasAccessBit, oldState);
    RELEASE_ASSERT(!(oldState & stoppedBit), oldState);
}

void Heap::clearMutatorWaiting()
{
    // The waiter, or the conductor serving it.
    ASSERT(currentThreadIsAccessHolder() || m_collector->currentThreadIsConductor());
    unsigned oldState = m_worldState.exchangeAnd(~mutatorWaitingBit);
    if (oldState & mutatorWaitingBit) {
        RELEASE_ASSERT(oldState & hasAccessBit, oldState);
        RELEASE_ASSERT(!(oldState & stoppedBit), oldState);
    }
}

void Heap::sweepAndClearCachesInEpilogue()
{
    {
        SweepingScope sweepingScope(*this);
        pruneUnusedSourceProviderCaches();
        sweepEagerlyInEpilogue();
    }
#if ENABLE(WEBASSEMBLY)
    Wasm::TypeInformation::cleanupIfRequested();
#endif
    
    if (HasOwnPropertyCache* cache = vm().hasOwnPropertyCache())
        cache->clear();
    if (auto* cache = vm().megamorphicCache())
        cache->age(m_lastCollectionScope && m_lastCollectionScope.value() == CollectionScope::Full ? CollectionScope::Full : CollectionScope::Eden);

    if (m_lastCollectionScope && m_lastCollectionScope.value() == CollectionScope::Full) {
        if (JSONCache* cache = vm().jsonCacheIfUsed())
            cache->clearStrings();
        // Compiled code reads these tables itself. They have a fixed size, so what they keep is bounded.
        if (!Options::runsCompiledImage())
            vm().numericStrings.clearOnGarbageCollection();
        vm().stringReplaceCache.clear();
    }
    vm().keyAtomStringCache.clear();
    vm().nonLatin1SingleCharacterStringCache.clear();
    if (auto* cache = vm().stringSplitCache())
        cache->clear();
    if (JSONCache* cache = vm().jsonCacheIfUsed())
        cache->clearJSStrings();

    vm().immutableButterflyToStringCache.clear();

    for (auto* observer : m_observers)
        observer->clearCachesInEpilogue();
}

void Heap::runCollectionEpilogue()
{
    MonotonicTime before;
    if (Options::logGC()) [[unlikely]] {
        before = MonotonicTime::now();
        dataLog("[GC<", RawPointer(this), ">: epilogue ");
    }

    if (!m_didSkipMarkingInLastCollection)
        sweepAndClearCachesInEpilogue();

    // A callback may add or remove callbacks, so index into the vector rather than iterating it.
    for (size_t i = 0; i < m_gcCompletionCallbacks.size();) {
        GCCompletionCallback callback = m_gcCompletionCallbacks[i];
        callback.run(vm());
        if (i < m_gcCompletionCallbacks.size() && m_gcCompletionCallbacks[i] == callback)
            ++i;
    }

#if USE(BUN_JSC_ADDITIONS)
    if (Options::evacuateAuxiliaryBlocksAfterEveryFullCollection() && m_lastCollectionScope && m_lastCollectionScope.value() == CollectionScope::Full) [[unlikely]]
        m_auxiliaryEvacuationIsDue = true;
#endif
    
    if (shouldSweepSynchronously())
        sweepSynchronously();

    if (Options::logGC()) [[unlikely]] {
        MonotonicTime after = MonotonicTime::now();
        dataLog((after - before).milliseconds(), "ms]\n");
    }
}

void Heap::waitForMembershipChange(Collector::MembershipChange::Ticket ticket)
{
    waitForCollector([&] {
        return m_collector->hasAppliedMembershipChange(ticket);
    });
}

void Heap::waitForCollection(GCRequest::Ticket ticket)
{
    waitForCollector([&] {
        return m_collector->hasServedTicket(ticket);
    });
}

void Heap::waitForAllCollections()
{
    waitForCollector([&] {
        return !m_collector->hasPendingGCRequest();
    });
}

void Heap::sweepEagerlyInEpilogue()
{
    m_objectSpace.sweepPreciseAllocations();
#if ENABLE(WEBASSEMBLY)
    // We hold onto a lot of memory, so it makes a lot of sense to be swept eagerly.
    if (m_webAssemblyMemorySpace)
        m_webAssemblyMemorySpace->sweep();
#endif
}

void Heap::willStartCollection(CollectionScope scope)
{
    ASSERT(isInPhase(CollectorPhase::Begin));
    if (m_collectionScope) {
        dataLogLn("Collection scope already set during GC: ", *m_collectionScope);
        RELEASE_ASSERT_NOT_REACHED();
    }

    dataLogIf(Options::logGC(), "=> ");
    
    m_collectionScope = scope;
    if (scope == CollectionScope::Full) {
        m_shouldDoFullCollection = false;
        dataLogIf(Options::logGC(), "FullCollection, ");
        m_sizeBeforeLastFullCollect = m_sizeAfterLastCollect + totalBytesAllocatedThisCycle();
        m_extraMemorySize = 0;
        m_deprecatedExtraMemorySize = 0;
#if ENABLE(RESOURCE_USAGE)
        m_externalMemorySize = 0;
#endif
        m_shouldDoOpportunisticFullCollection = false;
        if (m_fullActivityCallback)
            m_fullActivityCallback->willCollect();
    } else {
        ASSERT(scope == CollectionScope::Eden);
        dataLogIf(Options::logGC(), "EdenCollection, ");
        m_sizeBeforeLastEdenCollect = m_sizeAfterLastCollect + totalBytesAllocatedThisCycle();
        m_bytesAllocatedBeforeLastEdenCollect = totalBytesAllocatedThisCycle();
    }

    if (m_edenActivityCallback)
        m_edenActivityCallback->willCollect();

    for (auto* observer : m_observers)
        observer->willGarbageCollect();

    if (m_verifier) [[unlikely]] {
        // Verify that live objects from the last GC cycle haven't been corrupted by
        // mutators before we begin this new GC cycle.
        m_verifier->verify(HeapVerifier::Phase::BeforeGC);

        m_verifier->startGC();
        m_verifier->gatherLiveCells(HeapVerifier::Phase::BeforeMarking);
    }
}

void Heap::cancelDeferredWorkIfNeeded()
{
    WTF::protect(vm().deferredWorkTimer)->cancelPendingWork(vm());
}

void Heap::reapWeakHandles()
{
    m_objectSpace.reapWeakSets();
}

void Heap::reconcileWeakGCHashTables()
{
    CollectionScope collectionScope = m_collectionScope.value_or(CollectionScope::Full);
    if (collectionScope == CollectionScope::Full) {
        for (auto* weakGCHashTable : m_weakGCHashTables)
            weakGCHashTable->reconcileWeakReferencesAtGCEnd(vm(), collectionScope);
        m_dirtyWeakGCHashTables.forEach([](WeakGCHashTable* weakGCHashTable) {
            weakGCHashTable->remove();
        });
        return;
    }

    // Only a table that gained an entry since the last collection can hold an entry that dies here:
    // everything that survived that collection is old, and an eden collection cannot free it.
    m_dirtyWeakGCHashTables.forEach([&](WeakGCHashTable* weakGCHashTable) {
        weakGCHashTable->remove();
        weakGCHashTable->reconcileWeakReferencesAtGCEnd(vm(), collectionScope);
    });
}

void Heap::sweepArrayBuffersInParallel()
{
    m_arrayBuffers.sweepInParallel(
        vm(),
        collectionScope().value_or(CollectionScope::Full),
        [](ArrayBuffer* buffer) {
            if (!buffer->canBeDeletedOnAnotherThread())
                return false;
            ASSERT(!buffer->refCount());
            delete buffer;
            return true;
        });
}

void Heap::snapshotUnswept()
{
    TimingScope timingScope(*this, "Heap::snapshotUnswept"_s);
    m_objectSpace.snapshotUnswept();
}

void Heap::pruneUnusedSourceProviderCaches()
{
    if (m_lastCollectionScope && m_lastCollectionScope.value() == CollectionScope::Full)
        vm().pruneUnusedSourceProviderCaches();
}

void Heap::updateAllocationLimits()
{
    constexpr bool verbose = false;
    
    dataLogLnIf(verbose, "\nnonOversizedBytesAllocatedThisCycle = ", m_nonOversizedBytesAllocatedThisCycle, ", oversizedBytesAllocatedThisCycle", m_oversizedBytesAllocatedThisCycle);
    
    // Calculate our current heap size threshold for the purpose of figuring out when we should
    // run another collection. This isn't the same as either size() or capacity(), though it should
    // be somewhere between the two. The key is to match the size calculations involved calls to
    // didAllocate(), while never dangerously underestimating capacity(). In extreme cases of
    // fragmentation, we may have size() much smaller than capacity().
    size_t currentHeapSize = 0;

    // For marked space, we use the old generation's cell bytes. This matches the logic for
    // BlockDirectory's calls to didAllocate(), which effectively accounts for the total size of
    // objects allocated rather than blocks used. This will underestimate capacity(), and in case
    // of fragmentation, this may be substantial. Fortunately, marked space rarely fragments because
    // cells usually have a narrow range of sizes. So, the underestimation is probably OK.
    currentHeapSize += m_oldGenerationCellBytes;
    dataLogLnIf(verbose, "oldGenerationCellBytes = ", m_oldGenerationCellBytes, ", currentHeapSize = ", currentHeapSize);

    // It's up to the user to ensure that extraMemorySize() ends up corresponding to allocation-time
    // extra memory reporting.
    auto computedExtraMemorySize = extraMemorySize();
    currentHeapSize += computedExtraMemorySize;
    if (ASSERT_ENABLED) {
        CheckedSize checkedCurrentHeapSize = m_oldGenerationCellBytes;
        checkedCurrentHeapSize += computedExtraMemorySize;
        ASSERT(!checkedCurrentHeapSize.hasOverflowed() && checkedCurrentHeapSize == currentHeapSize);
    }

    dataLogLnIf(verbose, "extraMemorySize() = ", computedExtraMemorySize, ", currentHeapSize = ", currentHeapSize);

    // Get critical memory threshold for next cycle.
    bool isCritical = overCriticalMemoryThreshold(MemoryThresholdCallType::Direct);

    if (m_collectionScope && m_collectionScope.value() == CollectionScope::Full) {
        // To avoid pathological GC churn in very small and very large heaps, we set
        // the new allocation limit based on the current size of the heap, with a
        // fixed minimum.
        size_t lastMaxHeapSize = m_maxHeapSize;
        size_t limit = memoryLimitForGrowth();
        m_maxHeapSize = std::max(minHeapSize(m_heapType, limit), proportionalHeapSize(currentHeapSize, limit));
        m_maxEdenSize = m_maxHeapSize - currentHeapSize;
        if (m_isInOpportunisticTask && !isCritical) {
            // After an Opportunistic Full GC, we allow eden to occupy all the space we recovered.
            // In this case, m_maxHeapSize may be larger than currentHeapSize + m_maxEdenSize.
            // Note that m_maxEdenSize is still used when we increase m_maxHeapSize after an
            // Eden GC to ensure that eden can grow to at least m_maxHeapSize.
            m_maxHeapSize = std::max(m_maxHeapSize, lastMaxHeapSize);
        }
        dataLogLnIf(verbose, "Full: maxHeapSize = ", m_maxHeapSize);
        dataLogLnIf(verbose, "Full: maxEdenSize = ", m_maxEdenSize);
        m_sizeAfterLastFullCollect = currentHeapSize;
        dataLogLnIf(verbose, "Full: sizeAfterLastFullCollect = ", currentHeapSize);
        m_bytesAbandonedSinceLastFullCollect = 0;
        dataLogLnIf(verbose, "Full: bytesAbandonedSinceLastFullCollect = ", 0);
    } else {
        ASSERT(currentHeapSize >= m_sizeAfterLastCollect);
        // Theoretically, we shouldn't ever scan more memory than the heap size we planned to have.
        // But we are sloppy, so we have to defend against the overflow.
        size_t remainingHeapSize = currentHeapSize > m_maxHeapSize ? 0 : m_maxHeapSize - currentHeapSize;
        dataLogLnIf(verbose, "Eden: remainingHeapSize = ", remainingHeapSize);
        m_sizeAfterLastEdenCollect = currentHeapSize;
        dataLogLnIf(verbose, "Eden: sizeAfterLastEdenCollect = ", currentHeapSize);
        double edenToOldGenerationRatio = (double)remainingHeapSize / (double)m_maxHeapSize;
        if (edenToOldGenerationRatio < Options::minEdenToOldGenerationRatio())
            m_shouldDoFullCollection = true;
        m_maxHeapSize = std::max(m_maxHeapSize, currentHeapSize + m_maxEdenSize);
        dataLogLnIf(verbose, "Eden: maxHeapSize = ", m_maxHeapSize);
        dataLogLnIf(verbose, "Eden: maxEdenSize = ", m_maxEdenSize);
        if (m_fullActivityCallback) {
            ASSERT(currentHeapSize >= m_sizeAfterLastFullCollect);
            m_fullActivityCallback->didAllocate(*this, currentHeapSize - m_sizeAfterLastFullCollect);
        }
    }

    m_sizeAfterLastCollect = currentHeapSize;
#if USE(BUN_JSC_ADDITIONS)
    if (std::exchange(m_reenableEdenActivityCallback, false) && m_edenActivityCallback)
        m_edenActivityCallback->setEnabled(true);
    if (std::exchange(m_reenableFullActivityCallback, false) && m_fullActivityCallback)
        m_fullActivityCallback->setEnabled(true);
#endif
    dataLogLnIf(verbose, "sizeAfterLastCollect = ", m_sizeAfterLastCollect);
#if USE(BUN_JSC_ADDITIONS)
    m_bytesAllocatedInPastCycles += totalBytesAllocatedThisCycle();
#endif
    m_nonOversizedBytesAllocatedThisCycle = 0;
    m_oversizedBytesAllocatedThisCycle = 0;
    m_hasAllocatedSinceLastCollection = !Options::runsCompiledImage();
    m_lastOversizedAllocationThisCycle = 0;

    dataLogIf(Options::logGC(), "=> ", currentHeapSize / 1024, "kb, ");
}

void Heap::didFinishCollection()
{
    ASSERT(isInPhase(CollectorPhase::End));
    CollectionScope scope = *m_collectionScope;

#if ENABLE(RESOURCE_USAGE)
    ASSERT(externalMemorySize() <= extraMemorySize());
#endif

    if (HeapProfiler* heapProfiler = vm().heapProfiler()) {
        gatherExtraHeapData(*heapProfiler);
        removeDeadHeapSnapshotNodes(*heapProfiler);
    }

    if (m_verifier) [[unlikely]]
        m_verifier->endGC();

    RELEASE_ASSERT(m_collectionScope);
    m_lastCollectionScope = m_collectionScope;
    m_collectionScope = std::nullopt;

    for (auto* observer : m_observers)
        observer->didGarbageCollect(scope);

#if USE(MIMALLOC)
    // Process retired theap pages and queue arena purges; the consumer's
    // mimalloc scavenger thread does the actual madvise off the GC thread.
    if (scope == CollectionScope::Full)
        bmalloc::api::scavengeThisThread(/* force */ false);
#endif

    if (HeapInternal::verbose) {
        dataLogLn(HeapInternal::verbose, "Heap state after GC:");
        m_objectSpace.dumpBits();
    }
}

void Heap::recordCollectionTime(Seconds duration)
{
    ASSERT(isInPhase(CollectorPhase::End));
    ASSERT(!m_collectionScope);

    if (m_lastCollectionScope == CollectionScope::Full)
        m_lastFullGCLength = duration;
    else
        m_lastEdenGCLength = duration;

    MonotonicTime now = MonotonicTime::now();
    m_lastGCEndTime = now;
    m_totalGCTime += now - m_currentGCStartTime;
    if (m_lastCollectionScope == CollectionScope::Full)
        m_lastFullGCEndTime = m_lastGCEndTime;
}

GCActivityCallback* Heap::fullActivityCallback()
{
    return m_fullActivityCallback.get();
}

GCActivityCallback* Heap::edenActivityCallback()
{
    return m_edenActivityCallback.get();
}

void Heap::setGarbageCollectionTimerEnabled(bool enable)
{
    // An explicit choice supersedes setInitialAllocationBudget()'s "re-enable after the first collection".
    m_reenableEdenActivityCallback = false;
    m_reenableFullActivityCallback = false;
    if (m_fullActivityCallback)
        m_fullActivityCallback->setEnabled(enable);
    if (m_edenActivityCallback)
        m_edenActivityCallback->setEnabled(enable);
}

constexpr size_t oversizedAllocationThreshold = 64 * KB;
void Heap::didAllocate(size_t bytes)
{
    m_hasAllocatedSinceLastCollection = true;
    if (bytes >= oversizedAllocationThreshold) {
        m_oversizedBytesAllocatedThisCycle += bytes;
        m_lastOversizedAllocationThisCycle = bytes;
    } else
        m_nonOversizedBytesAllocatedThisCycle += bytes;

    // totalBytesAllocatedThisCycle() depends on values updated above.
    // So, only do this m_edenActivityCallback after updating those values.
    if (m_edenActivityCallback)
        m_edenActivityCallback->didAllocate(*this, totalBytesAllocatedThisCycle() + m_bytesAbandonedSinceLastFullCollect);

    performIncrement(bytes);
}

void Heap::addFinalizer(JSCell* cell, CFinalizer finalizer)
{
    // The handle lives in the cell's heap but names this heap's owner, which has to outlive it.
    ASSERT(cell->heap() == this);
    WeakSet::allocate(cell, &m_cFinalizerOwner, std::bit_cast<void*>(finalizer)); // Balanced by CFinalizerOwner::finalize().
}

void Heap::addFinalizer(JSCell* cell, LambdaFinalizer function)
{
    ASSERT(cell->heap() == this);
    WeakSet::allocate(cell, &m_lambdaFinalizerOwner, function.leak()); // Balanced by LambdaFinalizerOwner::finalize().
}

WeakHandleOwner::FinalizeResult Heap::CFinalizerOwner::finalize(Handle<Unknown> handle, void* context)
{
    CFinalizer finalizer = std::bit_cast<CFinalizer>(context);
    finalizer(handle.get().asCell());
    return FinalizeResult::DeallocateImpl;
}

WeakHandleOwner::FinalizeResult Heap::LambdaFinalizerOwner::finalize(Handle<Unknown> handle, void* context)
{
    auto finalizer = WTF::adopt(static_cast<LambdaFinalizer::Impl*>(context));
    finalizer(handle.get().asCell());
    return FinalizeResult::DeallocateImpl;
}

void Heap::collectNowFullIfNotDoneRecently(Synchronousness synchronousness)
{
    if (!m_fullActivityCallback) {
        collectNow(synchronousness, CollectionScope::Full);
        return;
    }

    if (m_fullActivityCallback->didGCRecently()) {
        // A synchronous GC was already requested recently so we merely accelerate next collection.
        reportAbandonedObjectGraph();
        return;
    }

    m_fullActivityCallback->setDidGCRecently(true);
    collectNow(synchronousness, CollectionScope::Full);
}

void Heap::setFullActivityCallback(RefPtr<GCActivityCallback>&& callback)
{
    m_fullActivityCallback = WTF::move(callback);
}

void Heap::setEdenActivityCallback(RefPtr<GCActivityCallback>&& callback)
{
    m_edenActivityCallback = WTF::move(callback);
}

void Heap::disableStopIfNecessaryTimer()
{
    m_stopIfNecessaryTimer->disable();
}

bool Heap::shouldSweepSynchronously()
{
    // updateAllocationLimits() updates info that overCriticalMemoryThreshold() needs.
    return (ASAN_ENABLED && Options::runsCompiledImage()) || overCriticalMemoryThreshold() || Options::sweepSynchronously() || VM::isInMiniMode();
}

#if USE(BUN_JSC_ADDITIONS)
bool Heap::isIdleCollection() const
{
    return m_collector->m_currentRequest.isIdle;
}

void Heap::setInitialAllocationBudget(size_t bytes)
{
    if (m_sizeAfterLastCollect || m_lastCollectionScope)
        return; // a collection already ran; the heap is sizing itself from what it found
    if (bytes <= m_maxEdenSize)
        return;
    m_maxEdenSize = bytes;
    m_maxHeapSize = bytes;
    // The allocation-paced timers would otherwise bring the first collection in well under the budget; they come back
    // on as soon as any collection (budget, explicit request, memory pressure) has run.
    if (m_edenActivityCallback && m_edenActivityCallback->isEnabled()) {
        m_edenActivityCallback->setEnabled(false);
        m_reenableEdenActivityCallback = true;
    }
    if (m_fullActivityCallback && m_fullActivityCallback->isEnabled()) {
        m_fullActivityCallback->setEnabled(false);
        m_reenableFullActivityCallback = true;
    }
}
#endif

void Heap::addDetachedWeakBlock(Locker<Lock>& locker, WeakBlock* block)
{
    RELEASE_ASSERT(!block->next() && !block->prev());
    ASSERT(&block->heap() == this);
    block->setDetached(locker);
    m_detachedWeakBlocks.append(block);
}

void Heap::releaseDetachedWeakBlock(Locker<Lock>& locker, WeakBlock* block, IsConcurrent isConcurrent)
{
    ASSERT(&block->heap() == this);
    m_detachedWeakBlocks.remove(block);
    returnWeakBlockToPool(locker, block, isConcurrent);
}

void Heap::returnWeakBlockToPool(Locker<Lock>& locker, WeakBlock* block, IsConcurrent isConcurrent)
{
    ASSERT(&block->heap() == this);
    ASSERT(block->isEmpty());

    addWeakBlockToPool(locker, block);

    // Destroying a block updates the mutator's block accounting, so a concurrent caller can leave the
    // pool over its limit for the mutator to trim here. Concurrent markers read Weak<>s without a lock
    // (e.g. SlotVisitor::append(const Weak<T>&)), so one may still hold a WeakImpl* into a pooled
    // block; trimPooledWeakBlocksAfterMarking() trims once they have stopped.
    if (isConcurrent == IsConcurrent::No && !m_objectSpace.isMarking())
        trimWeakBlockPool();
}

void Heap::trimWeakBlockPool()
{
    unsigned maxPooled = maxPooledWeakBlocks();
    while (m_pooledWeakBlockCount > maxPooled)
        WeakBlock::destroy(*this, takeWeakBlockFromPool());
}

void Heap::addWeakBlockToPool(Locker<Lock>& locker, WeakBlock* block)
{
    RELEASE_ASSERT(!block->next() && !block->prev());
    block->setPooled(locker);
    m_pooledWeakBlocks.push(block);
    ++m_pooledWeakBlockCount;
}

void Heap::trimPooledWeakBlocksAfterMarking()
{
    ASSERT(isInPhase(CollectorPhase::End));
    Locker locker { m_weakBlockLock };
    trimWeakBlockPool();
}

unsigned Heap::maxPooledWeakBlocks()
{
    unsigned divisor = Options::weakBlockPoolDivisor();
    if (!divisor)
        return 0;

    // One spare per divisor MarkedBlocks, so a bigger heap keeps a proportionally bigger cache.
    // The floor covers a heap too small for the ratio to name anything; the ceiling keeps the
    // cache from becoming a memory sink in its own right.
    constexpr unsigned minPooledWeakBlocks = 8;
    constexpr unsigned maxPooledWeakBlocksEver = 1024;
    size_t pooled = m_objectSpace.capacity() / (MarkedBlock::blockSize * static_cast<size_t>(divisor));
    return clampTo<unsigned>(pooled, minPooledWeakBlocks, maxPooledWeakBlocksEver);
}

WeakBlock* Heap::takeWeakBlockFromPool()
{
    WeakBlock* block = m_pooledWeakBlocks.removeHead();
    if (block)
        --m_pooledWeakBlockCount;
    return block;
}

void Heap::destroyAllPooledWeakBlocks()
{
    while (WeakBlock* block = m_pooledWeakBlocks.removeHead())
        WeakBlock::destroy(*this, block);
    m_pooledWeakBlockCount = 0;
}

void Heap::forEachCodeBlockImpl(NOESCAPE const ScopedLambda<void(CodeBlock*)>& func)
{
    // We don't know the full set of CodeBlocks until compilation has terminated.
    completeAllJITPlans();

    return m_codeBlocks->iterate(func);
}

void Heap::forEachCodeBlockIgnoringJITPlansImpl(const AbstractLocker& locker, NOESCAPE const ScopedLambda<void(CodeBlock*)>& func)
{
    return m_codeBlocks->iterate(locker, func);
}

void Heap::writeBarrierSlowPath(const JSCell* from)
{
    if (mutatorShouldBeFenced()) [[unlikely]] {
        // In this case, the barrierThreshold is the tautological threshold, so from could still be
        // not black. But we can't know for sure until we fire off a fence.
        WTF::storeLoadFence();
        if (from->cellState() != CellState::PossiblyBlack)
            return;
    }
    
    addToRememberedSet(from);
}

void Heap::writeBarrierSlowPath(const JSCell* from, JSCell* to)
{
    if (m_storedCellLog && !mutatorShouldBeFenced() && m_storedCellLog->tryRemember(from, to))
        return;
    writeBarrierSlowPath(from);
}

StoredCellLog& Heap::storedCellLog()
{
    if (!m_storedCellLog)
        m_storedCellLog = makeUniqueWithoutFastMallocCheck<StoredCellLog>();
    return *m_storedCellLog;
}

bool Heap::isOutsideCage(AlignedMemoryAllocator* allocator) const
{
#if BUSE(HARDENED_MALLOC)
    if (allocator == fastMallocCellAllocator.get())
        return true;
#endif
    return allocator == fastMallocAllocator.get() || allocator == primitiveGigacageAllocator.get();
}

bool Heap::tryCollectForExhaustedCage(GCDeferralContext* deferralContext, AlignedMemoryAllocator* exhaustedAllocator)
{
    if (!MarkedBlockCage::isRequired())
        return false;
    // A collection takes its own memory from malloc. Where malloc has none for storage, the caller throws.
    if (isOutsideCage(exhaustedAllocator))
        return false;
    if (deferralContext || isDeferred()) {
        cage().didFindNoRoomWithoutCollecting();
        if (deferralContext)
            deferralContext->m_shouldGC = true;
        else
            m_didDeferGCWork = true;
        return false;
    }
    collectForExhaustedCage();
    return true;
}

void Heap::collectForExhaustedCage()
{
#if ENABLE(AOT)
    if (vm().hasCompiledCode())
        AOT::HeapHooks::willCollectForExhaustedCage(vm());
#endif
    collectNow(Sync, CollectionScope::Full);
#if ASAN_ENABLED
    // Under ASan a block keeps the cells that a collection found dead until the next collection.
    collectNow(Sync, CollectionScope::Full);
#endif
}

bool Heap::tryUseReserveOfExhaustedCage(AlignedMemoryAllocator* exhaustedAllocator)
{
    if (!MarkedBlockCage::isRequired())
        return false;
    if (isOutsideCage(exhaustedAllocator))
        return false;
    if (exhaustedAllocator == structureAllocator.get()) {
        if (!StructureAlignedMemoryAllocator::releaseReserve())
            return false;
        cage().addExhaustedHeap(MarkedBlockCage::ExhaustedHeap::Structures);
        vm().traps().setNeedsOutOfMemoryError(true);
        return true;
    }
    if (cage().releaseReserve()) {
        vm().traps().setNeedsOutOfMemoryError(true);
        return true;
    }
    if (!cage().releaseLastReserve())
        return false;
    MarkedBlockCage::willUseLastReserve(vm());
    return true;
}

size_t Heap::memoryLimitForGrowth()
{
    return MarkedBlockCage::isRequired() ? std::min(m_ramSize, cage().size()) : m_ramSize;
}

bool Heap::currentThreadIsDoingGCWork()
{
    return Thread::mayBeGCThread() || mutatorState() != MutatorState::Running;
}

void Heap::reportExtraMemoryVisited(size_t size)
{
    size_t* counter = &m_extraMemorySize;
    
    for (;;) {
        size_t oldSize = *counter;
        // FIXME: Change this to use SaturatingArithmetic when available.
        // https://bugs.webkit.org/show_bug.cgi?id=170411
        CheckedSize checkedNewSize = oldSize;
        checkedNewSize += size;
        size_t newSize = std::numeric_limits<size_t>::max();
        if (!checkedNewSize.hasOverflowed()) [[likely]]
            newSize = checkedNewSize.value();
        if (WTF::atomicCompareExchangeWeakRelaxed(counter, oldSize, newSize))
            return;
    }
}

#if ENABLE(RESOURCE_USAGE)
void Heap::reportExternalMemoryVisited(size_t size)
{
    size_t* counter = &m_externalMemorySize;

    for (;;) {
        size_t oldSize = *counter;
        if (WTF::atomicCompareExchangeWeakRelaxed(counter, oldSize, oldSize + size))
            return;
    }
}
#endif

void Heap::collectIfNecessaryOrDefer(GCDeferralContext* deferralContext)
{
    ASSERT(deferralContext || isDeferred() || !AssertNoGC::isInEffectOnCurrentThread());
    if constexpr (validateDFGDoesGC)
        vm().verifyCanGC();

    if (!m_isSafeToCollect)
        return;
    assertIsAccessHolder();

    switch (mutatorState()) {
    case MutatorState::Running:
    case MutatorState::Allocating:
        break;
    case MutatorState::Sweeping:
    case MutatorState::Collecting:
        return;
    }
    if (!Options::useGC()) [[unlikely]]
        return;

    if (MarkedBlockCage::isRequired() && !deferralContext && !isDeferred() && cage().owesCollection()) [[unlikely]] {
        cage().tryTakeBackOutOfMemoryError(vm());
        return;
    }
    
    if (mayNeedToStop()) {
        if (deferralContext)
            deferralContext->m_shouldGC = true;
        else if (isDeferred())
            m_didDeferGCWork = true;
        else
            stopIfNecessary();
    }
    
    auto shouldRequestGC = [&] () -> bool {
        bool logRequestGC = false;
        // Don't log if we already have a request pending or if we have to come back later so we don't flood dataFile.
        if (Options::logGC()) [[unlikely]]
            logRequestGC = !m_collector->hasPendingGCRequest() && !deferralContext && !isDeferred();
#if !USE(BUN_JSC_ADDITIONS)
        if (Options::gcMaxHeapSize()) [[unlikely]] {
            size_t bytesAllocatedThisCycle = totalBytesAllocatedThisCycle();
            if (bytesAllocatedThisCycle <= Options::gcMaxHeapSize())
                return false;
            dataLogLnIf(logRequestGC, "Requesting GC because bytes allocated this cycle: ", bytesAllocatedThisCycle, " exceed Options::gcMaxHeapSize(): ", Options::gcMaxHeapSize());
            return true;
        }
#endif

        ASSERT(m_maxHeapSize > m_sizeAfterLastCollect);
        size_t bytesAllowedThisCycle = m_maxHeapSize - m_sizeAfterLastCollect;

        bool isCritical = overCriticalMemoryThreshold();
        if (isCritical)
            bytesAllowedThisCycle = std::min(m_maxEdenSizeWhenCritical, bytesAllowedThisCycle);

        size_t bytesAllocatedThisCycle = totalBytesAllocatedThisCycle();

#if USE(BUN_JSC_ADDITIONS)
        if (Options::gcMaxHeapSize()) {
            if (bytesAllocatedThisCycle > Options::gcMaxHeapSize()) {
                dataLogLnIf(logRequestGC, "Requesting GC because bytes allocated this cycle: ", bytesAllocatedThisCycle, " exceed Options::gcMaxHeapSize(): ", Options::gcMaxHeapSize());
                return true;
            }
        }
#endif

        if (bytesAllocatedThisCycle <= bytesAllowedThisCycle)
            return false;

        // We don't want to GC if the last oversized allocation makes up too much of the memory allocated this cycle since it's likely
        //  that object is still live and doesn't give us much indication about how much memory we could actually reclaim. That said,
        // if the system is cricital or we have a small heap we want to be very agressive about reclaiming memory to reduce overall
        // pressure on the system.
        if (!isCritical && m_heapType == HeapType::Large) {
            if (static_cast<double>(m_lastOversizedAllocationThisCycle) / bytesAllocatedThisCycle > 1.0 / 3.0)
                return false;
        }

        dataLogLnIf(logRequestGC, "Requesting GC because bytes allocated this cycle: ", bytesAllocatedThisCycle, " exceed bytes allowed: ", bytesAllowedThisCycle, ConditionalDump(isCritical, " (critical)"), " normal bytes: ", m_nonOversizedBytesAllocatedThisCycle, " oversized bytes: ", m_oversizedBytesAllocatedThisCycle, " last oversized: ", m_lastOversizedAllocationThisCycle);
        return true;
    };
    if (!shouldRequestGC())
        return;

    if (deferralContext)
        deferralContext->m_shouldGC = true;
    else if (isDeferred())
        m_didDeferGCWork = true;
    else {
        collectAsync();
        stopIfNecessary(); // This will immediately start the collection if we have the conn.
    }
}

void Heap::decrementDeferralDepthAndGCIfNeededSlow()
{
    // Can't do anything if we're still deferred.
    if (m_deferralDepth)
        return;
    
    ASSERT(!isDeferred());
    
    m_didDeferGCWork = false;
    // FIXME: Bring back something like the DeferGCProbability mode.
    // https://bugs.webkit.org/show_bug.cgi?id=166627
    collectIfNecessaryOrDefer();
}

void Heap::registerWeakGCHashTable(WeakGCHashTable* weakGCHashTable)
{
    m_weakGCHashTables.add(weakGCHashTable);
}

void Heap::unregisterWeakGCHashTable(WeakGCHashTable* weakGCHashTable)
{
    if (weakGCHashTable->isOnList())
        weakGCHashTable->remove();
    m_weakGCHashTables.remove(weakGCHashTable);
}

void Heap::addDirtyWeakGCHashTable(WeakGCHashTable* weakGCHashTable)
{
    ASSERT(!weakGCHashTable->isOnList());
    m_dirtyWeakGCHashTables.append(weakGCHashTable);
}

void WeakGCHashTable::addToDirtyList(VM& vm)
{
    vm.heap.addDirtyWeakGCHashTable(this);
}

void Heap::didAllocateBlock(size_t capacity)
{
#if ENABLE(RESOURCE_USAGE)
    m_blockBytesAllocated += capacity;
#else
    UNUSED_PARAM(capacity);
#endif
}

void Heap::didFreeBlock(size_t capacity)
{
#if ENABLE(RESOURCE_USAGE)
    m_blockBytesAllocated -= capacity;
#else
    UNUSED_PARAM(capacity);
#endif
}

#if ENABLE(SAMPLING_PROFILER)
constexpr bool samplingProfilerSupported = true;
template<typename Visitor>
static ALWAYS_INLINE void visitSamplingProfiler(VM& vm, Visitor& visitor) WTF_REQUIRES_SHARED_CAPABILITY(markerWithWorldStoppedRole)
{
    SamplingProfiler* samplingProfiler = vm.samplingProfiler();
    if (samplingProfiler) [[unlikely]] {
        JSC_BEGIN_REMOVABLE_ENTRY_POINT(Profilers, Abort, void)
        Locker locker { samplingProfiler->getLock() };
        samplingProfiler->processUnverifiedStackTraces();
        samplingProfiler->visit(visitor);
        if (Options::logGC() == GCLogging::Verbose)
            dataLog("Sampling Profiler data:\n", visitor);
        JSC_END_REMOVABLE_ENTRY_POINT
    }
};
#else
constexpr bool samplingProfilerSupported = false;
static UNUSED_FUNCTION void visitSamplingProfiler(VM&, AbstractSlotVisitor&) WTF_REQUIRES_SHARED_CAPABILITY(markerWithWorldStoppedRole) { };
#endif

Vector<std::unique_ptr<MarkingConstraint>> Heap::createCoreConstraints()
{
    Vector<std::unique_ptr<MarkingConstraint>> constraints;

    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "Cs"_s, "Conservative Scan"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this, lastVersion = static_cast<uint64_t>(0)] (auto& visitor) mutable {
            bool shouldNotProduceWork = lastVersion == m_collector->m_phaseVersion;
            SuperSamplerScope superSamplerScope(false);

            // For the GC Verfier, we would like to use the identical set of conservative roots
            // as the real GC. Otherwise, the GC verifier may report false negatives due to
            // variations in stack values. For this same reason, we will skip this constraint
            // when we're running the GC verification in the End phase.
            if (shouldNotProduceWork || visitor.collector().isMarkingForGCVerifier())
                return;
            
            TimingScope preConvergenceTimingScope(*this, "Constraint: conservative scan"_s);
            m_collector->assertIsMarkerWithWorldStopped();
            m_objectSpace.prepareForConservativeScan();
            m_jitStubRoutines->prepareForConservativeScan();

            {

                // We only want to do this when the mutator has the conn because that means we're under a safepoint.
                // If we tried to scan while not under a safepoint we could stop a thread that's in the process of calling
                // one of the callees we are looking for.
                // FIXME: Should we have two constraints for this? One for concurrent and one under safepoint at the bitter end.
                ConservativeRoots conservativeRoots(*this);

                gatherStackRoots(conservativeRoots);
                gatherVMRoots(conservativeRoots);

                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::ConservativeScan);
                visitor.append(conservativeRoots);
                if (auto* verifierVisitor = m_collector->m_verifierSlotVisitor.get()) [[unlikely]] {
                    SetRootMarkReasonScope rootScope(*verifierVisitor, RootMarkReason::ConservativeScan);
                    verifierVisitor->append(conservativeRoots);
                }
            }

            // JITStubRoutines must be visited after scanning ConservativeRoots since JITStubRoutines depend on the hook executed during gathering ConservativeRoots.
            SetRootMarkReasonScope rootScope(visitor, RootMarkReason::JITStubRoutines);
            m_jitStubRoutines->traceMarkedStubRoutines(visitor);
            if (auto* verifierVisitor = m_collector->m_verifierSlotVisitor.get()) [[unlikely]] {
                // It's important to cast the verifier's visitor to an AbstractSlotVisitor here
                // so that we'll call the AbstractSlotVisitor version of traceMarkedStubRoutines().
                AbstractSlotVisitor& visitor = *verifierVisitor;
                m_jitStubRoutines->traceMarkedStubRoutines(visitor);
            }
            lastVersion = m_collector->m_phaseVersion;
        })),
        ConstraintVolatility::GreyedByExecution,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Sequential));

    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "Msr"_s, "Misc Small Roots"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
            m_collector->assertIsMarkerWithWorldStopped();
            VM& vm = this->vm();
#if JSC_OBJC_API_ENABLED
            {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::ExternalRememberedSet);
                scanExternalRememberedSet(vm, visitor);
            }
#endif

            {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::StrongReferences);
                if (vm.smallStrings.needsToBeVisited(*m_collectionScope))
                    vm.smallStrings.visitStrongReferences(visitor);
#if USE(BUN_JSC_ADDITIONS)
                if (vm.clientData) {
                    if (auto* table = vm.clientData->decoderStringTable())
                        table->visitStrongReferences(visitor, m_collectionScope.value_or(CollectionScope::Full));
                }
#endif
            }
            
            {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::ProtectedValues);
                for (auto& pair : m_protectedValues)
                    visitor.appendUnbarriered(pair.key);
            }
            
            for (auto* observer : m_observers) {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::StrongReferences);
                observer->visitRoots(visitor);
            }

            if (m_storedCellLog) {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::ExternalRememberedSet);
                m_storedCellLog->visitAndReset(visitor);
            }

            if (!m_markListSet.isEmpty()) {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::ConservativeScan);
                MarkedVectorBase::markLists(visitor, m_markListSet);
            }

            {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::VMExceptions);
                visitor.appendUnbarriered(vm.exception());
                visitor.appendUnbarriered(vm.lastException());

                // We're going to m_terminationException directly instead of going through
                // the exception() getter because we want to assert in the getter that the
                // TerminationException has been reified. Here, we don't care if it is
                // reified or not.
                visitor.appendUnbarriered(vm.m_terminationException);
            }
        })),
        ConstraintVolatility::GreyedByExecution,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Sequential));

    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "Sh"_s, "Strong Handles"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
            m_collector->assertIsMarkerWithWorldStopped();
            SetRootMarkReasonScope rootScope(visitor, RootMarkReason::StrongHandles);
            m_strongSet.visitAggregate(visitor);
            vm().visitAggregate(visitor);
        })),
        ConstraintVolatility::GreyedByExecution,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Sequential));

    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "D"_s, "Debugger"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
            m_collector->assertIsMarkerWithWorldStopped();
            SetRootMarkReasonScope rootScope(visitor, RootMarkReason::Debugger);

            VM& vm = this->vm();
            if constexpr (samplingProfilerSupported)
                visitSamplingProfiler(vm, visitor);

            if (vm.typeProfiler())
                vm.typeProfilerLog()->visit(visitor);
            
            if (auto* shadowChicken = vm.shadowChicken())
                shadowChicken->visitChildren(visitor);
        })),
        ConstraintVolatility::GreyedByExecution,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Sequential));

    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "Ws"_s, "Weak Sets"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
            m_collector->assertIsMarkerWithWorldStopped();
            SetRootMarkReasonScope rootScope(visitor, RootMarkReason::WeakSets);
            RefPtr<SharedTask<void(decltype(visitor)&)>> task = m_objectSpace.forEachWeakInParallel<decltype(visitor)>(visitor);
            visitor.addParallelConstraintTask(WTF::move(task));
        })),
        ConstraintVolatility::GreyedByMarking,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Parallel));
    
    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "O"_s, "Output"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
            m_collector->assertIsMarkerWithWorldStopped();
            auto callOutputConstraint = [] (auto& visitor, HeapCell* heapCell, HeapCell::Kind) {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::Output);
                JSCell* cell = static_cast<JSCell*>(heapCell);
                cell->methodTable()->visitOutputConstraints(cell, visitor);
            };
            
            auto add = [&] (auto& set) {
                RefPtr<SharedTask<void(decltype(visitor)&)>> task = set.template forEachMarkedCellInParallel<decltype(visitor)>(callOutputConstraint);
                visitor.addParallelConstraintTask(WTF::move(task));
            };

            {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::ExecutableToCodeBlockEdges);
                add(functionExecutableSpaceAndSet.outputConstraintsSet);
                add(programExecutableSpaceAndSet.outputConstraintsSet);
                if (m_evalExecutableSpace)
                    add(m_evalExecutableSpace->outputConstraintsSet);
                if (m_moduleProgramExecutableSpace)
                    add(m_moduleProgramExecutableSpace->outputConstraintsSet);
            }
            if (m_weakMapSpace) {
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::WeakMapSpace);
                add(*m_weakMapSpace);
            }
        })),
        ConstraintVolatility::GreyedByMarking,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Parallel));

#if ENABLE(WEBASSEMBLY)
    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "Pbc"_s, "Pinball Completions"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
            // FIXME: Unlike the "Cs" constraint which is skipped during verification
            // because conservative roots are not stable, this skip is only here because
            // ConservativeRoots::genericAddPointer asserts isMarking(), which doesn't
            // hold during verification. This constraint could run always otherwise, but
            // that would require rethinking the assumptions in ConservativeRoots.
            if (visitor.collector().isMarkingForGCVerifier())
                return;
            IsoSubspace* subspace = m_pinballCompletionSpace.get();
            if (!subspace)
                return;
            m_collector->assertIsMarkerWithWorldStopped();
            // ConservativeRoots gathering requires an up-to-date precise allocations snapshot.
            m_objectSpace.prepareForConservativeScan();
            // FIXME: Add a second CellState for PinballCompletion so we can skip
            // pinballs whose conservative roots have already been gathered this cycle.
            ConservativeRoots conservativeRoots(*this);
            subspace->forEachMarkedCell([&](HeapCell* cell, HeapCell::Kind) {
                // For thread-safety analysis, which does not carry the capability asserted above into this lambda.
                m_collector->assertIsMarkerWithWorldStopped();
                auto* pinball = uncheckedDowncast<PinballCompletion>(static_cast<JSCell*>(cell));
                pinball->gatherConservativeRoots(conservativeRoots);
            });
            SetRootMarkReasonScope rootScope(visitor, RootMarkReason::PinballCompletionConservativeRoots);
            visitor.append(conservativeRoots);
        })),
        ConstraintVolatility::GreyedByMarking,
        ConstraintConcurrency::Sequential,
        ConstraintParallelism::Sequential));
#endif

#if ENABLE(JIT)
    if (Options::useJIT()) {
        constraints.append(makeUnique<SimpleMarkingConstraint>(
            "Jw"_s, "JIT Worklist"_s,
            MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
                m_collector->assertIsMarkerWithWorldStopped();
                SetRootMarkReasonScope rootScope(visitor, RootMarkReason::JITWorkList);

                ASSERT_IMPLIES(vm().numberOfActiveJITPlans(), m_collector->m_isCompilerThreadsSuspended);
                JITWorklist::ensureGlobalWorklist().visitWeakReferences(vm(), visitor);
                
                // FIXME: This is almost certainly unnecessary.
                // https://bugs.webkit.org/show_bug.cgi?id=166829
                JITWorklist::ensureGlobalWorklist().iterateCodeBlocksForGC(visitor,
                    vm(),
                    [&] (CodeBlock* codeBlock) {
                        visitor.appendUnbarriered(codeBlock);
                    });
                
                if (Options::logGC() == GCLogging::Verbose)
                    dataLog("JIT Worklists:\n", visitor);
            })),
            ConstraintVolatility::GreyedByMarking,
            ConstraintConcurrency::Concurrent,
            ConstraintParallelism::Sequential));
    }
#endif
    
    constraints.append(makeUnique<SimpleMarkingConstraint>(
        "Cb"_s, "CodeBlocks"_s,
        MAKE_MARKING_CONSTRAINT_EXECUTOR_PAIR(([this] (auto& visitor) {
            m_collector->assertIsMarkerWithWorldStopped();
            SetRootMarkReasonScope rootScope(visitor, RootMarkReason::CodeBlocks);
            iterateExecutingAndCompilingCodeBlocksWithoutHoldingLocks(visitor,
                [&] (CodeBlock* codeBlock) {
                    // Visit the CodeBlock as a constraint only if it's black.
                    if (visitor.isMarked(codeBlock)
                        && codeBlock->cellState() == CellState::PossiblyBlack)
                        visitor.visitAsConstraint(codeBlock);
                });
        })),
        ConstraintVolatility::SeldomGreyed,
        ConstraintConcurrency::Concurrent,
        ConstraintParallelism::Sequential));
    
    constraints.append(makeUnique<MarkStackMergingConstraint>(*this));

#if ENABLE(AOT)
    if (vm().hasCompiledCode()) {
        for (auto& constraint : AOT::createMarkingConstraints(vm()))
            constraints.append(WTF::move(constraint));
    }
#endif

    return constraints;
}

void Heap::addMarkingConstraint(std::unique_ptr<MarkingConstraint> constraint)
{
    // With collection off, the heap never joins and no constraint would run.
    if (!Options::useGC()) [[unlikely]]
        return;
    ASSERT(!m_isShuttingDown);
    assertIsAccessHolder();
    waitForMembershipChange(m_collector->requestMembershipChange({ Collector::MembershipChange::Kind::AddConstraint, this, WTF::move(constraint) }));
}

void Heap::notifyIsSafeToCollect()
{
    if (!Options::useGC()) [[unlikely]]
        return;

    MonotonicTime before;
    if (Options::logGC()) [[unlikely]] {
        before = MonotonicTime::now();
        dataLog("[GC<", RawPointer(this), ">: starting ");
    }
    
    // Applying the join also adds this heap's core constraints.
    m_collector->requestMembershipChange({ Collector::MembershipChange::Kind::Join, this, nullptr });
    
    m_isSafeToCollect = true;
    
    if (Options::collectContinuously())
        m_collector->startCollectingContinuously();
    
    dataLogIf(Options::logGC(), (MonotonicTime::now() - before).milliseconds(), "ms]\n");
}

// Use WTF_IGNORES_THREAD_SAFETY_ANALYSIS because this function conditionally locks m_collector->m_collectContinuouslyLock,
// which is not supported by analysis.
void Heap::preventCollection() WTF_IGNORES_THREAD_SAFETY_ANALYSIS
{
    if (!m_isSafeToCollect)
        return;
    assertIsAccessHolder();
    
    // Stops the collectContinuously thread from starting a collection. Unlocked by allowCollection(),
    // see PreventCollectionScope.
    m_collector->m_collectContinuouslyLock.lock();
    
    waitForAllCollections();
    
    // Now a collection can only start if this thread starts it.
    RELEASE_ASSERT(!m_collectionScope);
#if USE(BUN_JSC_ADDITIONS)
    m_isCollectionPrevented = true;
#endif
}

// Use WTF_IGNORES_THREAD_SAFETY_ANALYSIS because this function conditionally unlocks m_collector->m_collectContinuouslyLock,
// which is not supported by analysis.
void Heap::allowCollection() WTF_IGNORES_THREAD_SAFETY_ANALYSIS
{
    if (!m_isSafeToCollect)
        return;
    
#if USE(BUN_JSC_ADDITIONS)
    m_isCollectionPrevented = false;
#endif
    m_collector->m_collectContinuouslyLock.unlock();
}

void Heap::setMutatorShouldBeFenced(bool value)
{
    m_concurrentReaderCount.exchangeAdd(value - m_mutatorShouldBeFenced);
    m_mutatorShouldBeFenced = value;
    m_barrierThreshold = value ? tautologicalThreshold : blackThreshold;
#if ENABLE(AOT)
    if (vm().hasCompiledCode())
        AOT::HeapHooks::didChangeBarrierThreshold(vm(), m_barrierThreshold, value);
#endif
}

void Heap::performIncrement(size_t bytes)
{
    if (!m_objectSpace.isMarking())
        return;

    if (isDeferred())
        return;

    m_incrementBalance += bytes * Options::gcIncrementScale();

    // Save ourselves from crazy. Since this is an optimization, it's OK to go back to any consistent
    // state when the double goes wild.
    if (std::isnan(m_incrementBalance) || std::isinf(m_incrementBalance))
        m_incrementBalance = 0;
    
    if (m_incrementBalance < static_cast<double>(Options::gcIncrementBytes()))
        return;

    double targetBytes = m_incrementBalance;
    if (targetBytes <= 0)
        return;
    targetBytes = std::min(targetBytes, Options::gcIncrementMaxBytes());

    SlotVisitor& visitor = *m_mutatorSlotVisitor;
    ParallelModeEnabler parallelModeEnabler(visitor);
    size_t bytesVisited = visitor.performIncrementOfDraining(static_cast<size_t>(targetBytes));
    // incrementBalance may go negative here because it'll remember how many bytes we overshot.
    m_incrementBalance -= bytesVisited;
}

void Heap::addGCCompletionCallback(const GCCompletionCallback& callback)
{
    m_gcCompletionCallbacks.append(callback);
}

void Heap::removeGCCompletionCallback(const GCCompletionCallback& callback)
{
    m_gcCompletionCallbacks.removeFirst(callback);
}

void Heap::scheduleOpportunisticFullCollection()
{
    m_shouldDoOpportunisticFullCollection = true;
}

#define DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW(name, heapCellType, type) \
    IsoSubspace* Heap::name##Slow() \
    { \
        ASSERT(!m_##name); \
        auto space = makeUnique<IsoSubspace> ISO_SUBSPACE_INIT(*this, heapCellType, type); \
        WTF::storeStoreFence(); \
        m_##name = WTF::move(space); \
        return m_##name.get(); \
    }

FOR_EACH_JSC_DYNAMIC_COMMON_ISO_SUBSPACE(DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW)

#undef DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW

#define DEFINE_DYNAMIC_STRUCTURE_ISO_SUBSPACE_MEMBER_SLOW(name, heapCellType, type) \
    IsoSubspace* Heap::name##Slow() \
    { \
        ASSERT(!m_##name); \
        auto space = makeUnique<IsoSubspace>(#name ""_s, *this, heapCellType, WTF::roundUpToMultipleOf<type::atomSize>(sizeof(type)), type::numberOfLowerTierPreciseCells, structureAllocator.get()); \
        WTF::storeStoreFence(); \
        m_##name = WTF::move(space); \
        return m_##name.get(); \
    }

FOR_EACH_JSC_DYNAMIC_STRUCTURE_ISO_SUBSPACE(DEFINE_DYNAMIC_STRUCTURE_ISO_SUBSPACE_MEMBER_SLOW)

#undef DEFINE_DYNAMIC_STRUCTURE_ISO_SUBSPACE_MEMBER_SLOW

#define DEFINE_DYNAMIC_SPACE_AND_SET_MEMBER_SLOW(name, heapCellType, type, spaceType) \
    IsoSubspace* Heap::name##Slow() \
    { \
        ASSERT(!m_##name); \
        auto space = makeUnique<spaceType> ISO_SUBSPACE_INIT(*this, heapCellType, type); \
        WTF::storeStoreFence(); \
        m_##name = WTF::move(space); \
        return &m_##name->space; \
    }

DEFINE_DYNAMIC_SPACE_AND_SET_MEMBER_SLOW(evalExecutableSpace, destructibleCellHeapCellType, EvalExecutable, Heap::ScriptExecutableSpaceAndSets) // Hash:0x958e3e9d
DEFINE_DYNAMIC_SPACE_AND_SET_MEMBER_SLOW(moduleProgramExecutableSpace, destructibleCellHeapCellType, ModuleProgramExecutable, Heap::ScriptExecutableSpaceAndSets) // Hash:0x6506fa3c

#undef DEFINE_DYNAMIC_SPACE_AND_SET_MEMBER_SLOW

#define DEFINE_DYNAMIC_NON_ISO_SUBSPACE_MEMBER_SLOW(name, heapCellType, type, SubspaceType) \
    SubspaceType* Heap::name##Slow() \
    { \
        ASSERT(!m_##name); \
        auto space = makeUnique<SubspaceType>(ASCIILiteral(#SubspaceType " " #name), *this, heapCellType, cellAllocator()); \
        WTF::storeStoreFence(); \
        m_##name = WTF::move(space); \
        return m_##name.get(); \
    }

FOR_EACH_JSC_DYNAMIC_NON_ISO_SUBSPACE(DEFINE_DYNAMIC_NON_ISO_SUBSPACE_MEMBER_SLOW)
#undef DEFINE_DYNAMIC_NON_ISO_SUBSPACE_MEMBER_SLOW

#if ENABLE(WEBASSEMBLY)

void Heap::reportWasmCalleePendingDestruction(Ref<Wasm::Callee>&& callee)
{
    void* boxedCallee = CalleeBits::boxNativeCallee(callee.ptr());
    // This better be true or we won't find the callee in ConservativeRoots.
    ASSERT_UNUSED(boxedCallee, boxedCallee == removeArrayPtrTag(boxedCallee));

    Locker locker(m_wasmCalleesPendingDestructionLock);
    m_wasmCalleesPendingDestruction.add(WTF::move(callee));
}

bool Heap::isWasmCalleePendingDestruction(Wasm::Callee& callee)
{
    Locker locker(m_wasmCalleesPendingDestructionLock);
    return m_wasmCalleesPendingDestruction.contains(callee);
}

bool Heap::markWasmCalleeIfPending(Wasm::Callee* callee)
{
    if (!m_wasmCalleesPendingDestructionSnapshot.contains(callee))
        return false;
    m_wasmCalleesFoundOnStacks.add(callee);
    return true;
}

void Heap::beginMarkingWasmCallees()
{
    ASSERT(worldIsStopped());
    ASSERT(m_wasmCalleesPendingDestructionSnapshot.isEmpty());
    ASSERT(m_wasmCalleesFoundOnStacks.isEmpty());
    m_wasmCalleesPendingDestructionSnapshot.clear();
    m_wasmCalleesFoundOnStacks.clear();
    m_boxedWasmCalleeFilter = TinyBloomFilter<uintptr_t>();

    Locker locker(m_wasmCalleesPendingDestructionLock);
    for (auto& callee : m_wasmCalleesPendingDestruction) {
        m_wasmCalleesPendingDestructionSnapshot.add(callee.ptr());
        m_boxedWasmCalleeFilter.add(std::bit_cast<uintptr_t>(CalleeBits::boxNativeCallee(callee.ptr())));
    }
}

void Heap::releaseUnmarkedWasmCallees()
{
    ASSERT(worldIsStopped());
    if (m_wasmCalleesPendingDestructionSnapshot.isEmpty())
        return;

    // Release refs outside the lock since Callee destructors may call reportWasmCalleePendingDestruction.
    Vector<RefPtr<Wasm::Callee>, 8> wasmCalleesToRelease;
    {
        Locker locker(m_wasmCalleesPendingDestructionLock);
        wasmCalleesToRelease = m_wasmCalleesPendingDestruction.takeIf<8>([&](const auto& callee) {
            return m_wasmCalleesPendingDestructionSnapshot.contains(callee.ptr())
                && !m_wasmCalleesFoundOnStacks.contains(callee.ptr());
        });
    }

    // We need to ensure our thread sees all the new callsites otherwise we could be discarding a BBQCallee
    // for foo but a different Callee could still have a stale direct call to foo's BBQ code on this core.
    // Realistically, this is probably not needed, since we're essentially guarenteed to make a syscall
    // that will syncronize the instruction cache during GC. That said, this happens so infrequently it's
    // better to just have the code be clear.
    //
    // Note that this fence only covers callsites that were already repatched but might not be visible
    // here yet. It does not keep live Callee from holding a not yet repatched direct call to
    // the code about to freed.
    if (!wasmCalleesToRelease.isEmpty())
        WTF::crossModifyingCodeFence();

    m_wasmCalleesPendingDestructionSnapshot.clear();
    m_wasmCalleesFoundOnStacks.clear();
}

#endif

namespace GCClient {

#define INIT_CLIENT_ISO_SUBSPACE_FROM_SPACE_AND_SET(subspace) subspace(heap.subspace##AndSet.space)

#define INIT_CLIENT_ISO_SUBSPACE(name, heapCellType, type) \
    , name(heap.name)

Heap::Heap(JSC::Heap& heap)
    : m_server(heap)
    FOR_EACH_JSC_ISO_SUBSPACE(INIT_CLIENT_ISO_SUBSPACE)
    , INIT_CLIENT_ISO_SUBSPACE_FROM_SPACE_AND_SET(codeBlockSpace)
    , INIT_CLIENT_ISO_SUBSPACE_FROM_SPACE_AND_SET(functionExecutableSpace)
    , INIT_CLIENT_ISO_SUBSPACE_FROM_SPACE_AND_SET(programExecutableSpace)
    , INIT_CLIENT_ISO_SUBSPACE_FROM_SPACE_AND_SET(unlinkedFunctionExecutableSpace)
{
}

Heap::~Heap() = default;

#undef INIT_CLIENT_ISO_SUBSPACE
#undef CLIENT_ISO_SUBSPACE_INIT_FROM_SPACE_AND_SET


#define DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW_IMPL(name, heapCellType, type) \
    IsoSubspace* Heap::name##Slow() \
    { \
        ASSERT(!m_##name); \
        Locker locker { server().m_lock }; \
        JSC::IsoSubspace& serverSpace = *server().name<SubspaceAccess::OnMainThread>(); \
        auto space = makeUnique<IsoSubspace>(serverSpace); \
        WTF::storeStoreFence(); \
        m_##name = WTF::move(space); \
        return m_##name.get(); \
    }

#define DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW(name) \
    DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW_IMPL(name, unused, unused2) \

FOR_EACH_JSC_DYNAMIC_ISO_SUBSPACE(DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW_IMPL)

DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW(evalExecutableSpace)
DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW(moduleProgramExecutableSpace)

#undef DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW_IMPL
#undef DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_SLOW

} // namespace GCClient

} // namespace JSC
