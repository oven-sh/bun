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
#include "Collector.h"

#include "AOTHeapHooks.h"
#include "AOTRuntimeHooks.h"
#include "AddressSpaceBudget.h"
#include "CagedAlignedMemoryAllocator.h"
#include "CodeBlock.h"
#include "CodeBlockSetInlines.h"
#include "CollectorInlines.h"
#include "HeapHelperPool.h"
#include "HeapInlines.h"
#include "HeapVerifier.h"
#include "HelperThreadPool.h"
#include "IncrementalSweeper.h"
#include "JITWorklistInlines.h"
#include "JSCInlines.h"
#include "MarkedBlockCage.h"
#include "MarkingConstraintSet.h"
#include "MutatorScheduler.h"
#include "SpaceTimeMutatorScheduler.h"
#include "StochasticSpaceTimeMutatorScheduler.h"
#include "StructureAlignedMemoryAllocator.h"
#include "SubspaceInlines.h"
#include "SynchronousStopTheWorldMutatorScheduler.h"
#include "TypeProfiler.h"
#include "VerifierSlotVisitorInlines.h"
#include <wtf/ListDump.h>
#include <wtf/ParkingLot.h>
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <wtf/SystemTracing.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/Threading.h>

namespace JSC {

namespace CollectorInternal {
static constexpr bool verbose = false;
} // namespace CollectorInternal

namespace {

static double maxPauseMS(double thisPauseMS)
{
    static double maxPauseMS;
    maxPauseMS = std::max(thisPauseMS, maxPauseMS);
    return maxPauseMS;
}

} // anonymous namespace

class Collector::CollectorThread final : public AutomaticThread {
    WTF_MAKE_TZONE_ALLOCATED_INLINE(CollectorThread);
    WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR(CollectorThread);
public:
    CollectorThread(const AbstractLocker& locker, Collector& collector)
        : AutomaticThread(locker, collector.m_threadLock, collector.m_threadCondition.copyRef())
        , m_collector(collector)
    {
    }

    ASCIILiteral name() const final
    {
        return "JSC Heap Collector Thread"_s;
    }

private:
    PollResult poll(const AbstractLocker&) final
    {
        assertIsHeld(*m_collector.m_threadLock);
        m_collector.assertIsCollectorThread();
        if (m_collector.m_threadShouldStop) {
            m_collector.m_threadIsWorking = false;
            return PollResult::Stop;
        }
        if (m_collector.shouldCollectInCollectorThread()) {
            m_collector.m_threadIsWorking = true;
            return PollResult::Work;
        }
        m_collector.m_threadIsWorking = false;
        return PollResult::Wait;
    }

    WorkResult work() final
    {
        m_collector.assertIsCollectorThread();
#if ENABLE(AOT)
        AOT::HeapHooks::willWorkOnThisThread(m_collector.heap().vm());
#endif
        m_collector.collectInCollectorThread();
        return WorkResult::Continue;
    }

    void threadDidStart() final
    {
        Thread::registerGCThread(GCThreadType::Main);
#if ASSERT_ENABLED
        m_collector.m_collectorThreadUID.storeRelaxed(Thread::currentSingleton().uid());
#endif
    }

    void threadIsStopping(const AbstractLocker&) final
    {
        assertIsHeld(*m_collector.m_threadLock);
        ASSERT(!m_collector.m_threadIsWorking);
    }

    Collector& m_collector;
};

class Collector::ParallelMarkingClient final : public HelperThreadClient {
    WTF_MAKE_TZONE_ALLOCATED_INLINE(ParallelMarkingClient);
public:
    explicit ParallelMarkingClient(Collector& collector)
        : m_collector(collector)
    {
    }

    TaskResult runOneTask() final
    {
        // A helper that leaves has taken the demand away first (Collector::helperWillLeave).
        return m_collector.runParallelMarkingHelper() ? TaskResult::Ran : TaskResult::NoWork;
    }

private:
    Collector& m_collector;
};

namespace {

class GCThreadTypeScope {
    WTF_MAKE_NONCOPYABLE(GCThreadTypeScope);
public:
    explicit GCThreadTypeScope(GCThreadType type)
        : m_previousType(Thread::currentSingleton().gcThreadType())
    {
        Thread::registerGCThread(type);
    }

    ~GCThreadTypeScope()
    {
        Thread::registerGCThread(m_previousType);
    }

private:
    GCThreadType m_previousType;
};

} // anonymous namespace

WTF_MAKE_TZONE_ALLOCATED_IMPL(Collector);

auto Collector::createHelperClient(Collector& collector) -> HelperClient
{
    // Helpers that start lazily are threads of heapHelperPool(): a thread of it that the system refuses is left out
    // (ParallelHelperPool::Thread::isOptional()), and a worker of the shared HelperThreadPool is not. Every other collector
    // has its helpers on the shared pool.
    if (!startsHelpersLazily())
        return HelperClient(WTF::InPlaceType<std::unique_ptr<ParallelMarkingClient>>, makeUnique<ParallelMarkingClient>(collector));
    return HelperClient(WTF::InPlaceType<ParallelHelperClient>, &heapHelperPool());
}

Collector::Collector()
    : m_sharedCollectorMarkStack(makeUnique<MarkStackArray>())
    , m_sharedMutatorMarkStack(makeUnique<MarkStackArray>())
    , m_raceMarkStack(makeUnique<MarkStackArray>())
    , m_collectorSlotVisitor(makeUnique<SlotVisitor>(*this, "C"_s))
    , m_helperClient(createHelperClient(*this))
    , m_constraintSet(makeUnique<MarkingConstraintSet>())
    , m_threadLock(Box<Lock>::create())
    , m_threadCondition(AutomaticThreadCondition::create())
{
    auto* parallelMarkingClient = std::get_if<std::unique_ptr<ParallelMarkingClient>>(&m_helperClient);
    unsigned numberOfParallelThreads = parallelMarkingClient ? HelperThreadPool::singleton().maxConcurrency(HelperThreadClass::GC) : std::max(heapHelperPool().numberOfThreads(), Options::numberOfGCMarkers() - 1);
    m_numberOfParallelSlotVisitors = numberOfParallelThreads;
    if (parallelMarkingClient)
        HelperThreadPool::singleton().registerClient(**parallelMarkingClient, HelperThreadClass::GC, numberOfParallelThreads);

    if (Options::useConcurrentGC()) {
        if (Options::useStochasticMutatorScheduler())
            m_scheduler = makeUnique<StochasticSpaceTimeMutatorScheduler>(*this);
        else
            m_scheduler = makeUnique<SpaceTimeMutatorScheduler>(*this);
    } else {
        // We simulate turning off concurrent GC by making the scheduler say that the world
        // should always be stopped when the collector is running.
        m_scheduler = makeUnique<SynchronousStopTheWorldMutatorScheduler>();
    }

    Locker locker { *m_threadLock };
    lazyInitialize(m_thread, adoptRef(*new CollectorThread(locker, *this)));
}

Collector& Collector::globalCollector()
{
    RELEASE_ASSERT(Options::useGlobalGC());
    // Never destroyed, since it outlives every heap.
    static Collector* collector = new Collector;
    return *collector;
}

Collector::~Collector()
{
    if (auto* parallelMarkingClient = std::get_if<std::unique_ptr<ParallelMarkingClient>>(&m_helperClient))
        HelperThreadPool::singleton().unregisterClient(**parallelMarkingClient);
    RELEASE_ASSERT(m_heaps.isEmpty());
    RELEASE_ASSERT(!m_collectContinuouslyThread);
    {
        Locker locker { *m_threadLock };
        RELEASE_ASSERT(m_threadShouldStop);
    }
    m_raceMarkStack->clear();
}

void Collector::shutDown()
{
    stopCollectingContinuously();
    stopThread();
}

void Collector::stopThread()
{
    bool stopped = false;
    {
        Locker locker { *m_threadLock };
        RELEASE_ASSERT(!hasWorkWithLock());
        stopped = m_thread->tryStop(locker);
        m_threadShouldStop = true;
        if (!stopped)
            m_threadCondition->notifyOne(locker);
    }
    if (!stopped)
        m_thread->join();
}

void Collector::assertMarkStacksEmpty()
{
    bool ok = true;

    if (!m_sharedCollectorMarkStack->isEmpty()) {
        dataLog("FATAL: Shared collector mark stack not empty! It has ", m_sharedCollectorMarkStack->size(), " elements.\n");
        ok = false;
    }

    if (!m_sharedMutatorMarkStack->isEmpty()) {
        dataLog("FATAL: Shared mutator mark stack not empty! It has ", m_sharedMutatorMarkStack->size(), " elements.\n");
        ok = false;
    }

    if (Options::runsCompiledImage()) {
        Locker locker { m_markingMutex };
        if (!m_deferredRootRegions.isEmpty()) {
            dataLog("FATAL: ", m_deferredRootRegions.size(), " deferred root regions were not visited.\n");
            ok = false;
        }
    }

    forEachSlotVisitor(
        [&] (SlotVisitor& visitor) {
            if (visitor.isEmpty())
                return;

            dataLog("FATAL: Visitor ", RawPointer(&visitor), " is not empty!\n");
            ok = false;
        });

    RELEASE_ASSERT(ok);
}

bool Collector::isSubsumedByQueuedRequest(const GCRequest& request)
{
    Locker locker { *m_threadLock };
    for (const GCRequest& queuedRequest : m_requests) {
        if (request.subsumedBy(queuedRequest))
            return true;
    }
    return false;
}

GCRequest::Ticket Collector::requestCollection(Heap& requester, GCRequest request)
{
    Locker locker { *m_threadLock };
    // Once the thread is stopping, nothing would serve a request.
    RELEASE_ASSERT(!m_threadShouldStop);
    // We may be able to steal the conn. That only works if the collector is definitely not running
    // right now. This is an optimization that prevents the collector thread from ever starting in most
    // cases.
    ASSERT(m_lastServedTicket <= m_lastGrantedTicket);
    requester.assertIsAccessHolder();
    ASSERT(!(requester.m_worldState.load() & Heap::stoppedBit));
    // It's okay for a heap to request a GC while its membership is pending, but it can't be the conductor yet.
    if ((m_lastServedTicket == m_lastGrantedTicket) && !m_threadIsWorking && hasHeap(requester)) {
        dataLogLnIf(CollectorInternal::verbose, "Taking the conn.");
        requester.m_worldState.exchangeOr(Heap::mutatorHasConnBit);
    }

    m_requests.append(request);
    m_hasQueuedRequest.store(true, std::memory_order_relaxed);
    m_lastGrantedTicket++;
    // A mutator that has the conn serves the request at its next poll, and otherwise the collector thread does.
    if (!anyMutatorHasConnWithLock())
        m_threadCondition->notifyOne(locker);
    return m_lastGrantedTicket;
}

void Collector::didRelinquishConn()
{
    Locker locker { *m_threadLock };
    if (!hasWorkWithLock())
        return;
    RELEASE_ASSERT(!m_threadShouldStop);
    m_threadCondition->notifyOne(locker);
}

bool Collector::shouldCollectInCollectorThread()
{
    dataLogLnIf(CollectorInternal::verbose, "Mutator has the conn = ", anyMutatorHasConnWithLock());

    return hasWorkWithLock() && !anyMutatorHasConnWithLock();
}

CollectionScope Collector::decideCollectionScope()
{
    if (!Options::useGenerationalGC() || VM::isInMiniMode())
        return CollectionScope::Full;
    if (m_currentRequest.scope)
        return *m_currentRequest.scope;
    // FIXME: This policy probably needs rethinking for global collections, and overCriticalMemoryThreshold()
    // should be process-wide, not per heap, but Heap::collectNow depends on the Heap cache given a consistent result.
    bool anyHeapNeedsFullCollection = false;
    forEachHeap([&](Heap& heap) {
        if (heap.m_shouldDoFullCollection || heap.overCriticalMemoryThreshold())
            anyHeapNeedsFullCollection = true;
    });
    return anyHeapNeedsFullCollection ? CollectionScope::Full : CollectionScope::Eden;
}

void Collector::collectInCollectorThread()
{
    checkIsConductor(GCConductor::Collector);
    for (;;) {
        RunCurrentPhaseResult result = runCurrentPhase(GCConductor::Collector, nullptr);
        switch (result) {
        case RunCurrentPhaseResult::Finished:
            return;
        case RunCurrentPhaseResult::Continue:
            break;
        case RunCurrentPhaseResult::NeedCurrentThreadState:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
    }
}

bool Collector::tryEnsureThreadForWork()
{
#if ENABLE(AOT)
    if (!Thread::survivesFailedCreation())
        return true;
    Locker locker { *m_threadLock };
    return !hasWorkWithLock() || m_thread->tryEnsureUnderlyingThread(locker);
#else
    return true;
#endif
}

void Collector::collectInMutatorThread(Heap& conductor)
{
    conductor.assertIsAccessHolder();
    ASSERT(hasHeap(conductor));
    ASSERT(!m_conductingHeap);
    SetForScope setConductingHeap { m_conductingHeap, &conductor };
    checkIsConductor(GCConductor::Mutator);
    for (;;) {
        RunCurrentPhaseResult result = runCurrentPhase(GCConductor::Mutator, nullptr);
        switch (result) {
        case RunCurrentPhaseResult::Finished:
            return;
        case RunCurrentPhaseResult::Continue:
            break;
        case RunCurrentPhaseResult::NeedCurrentThreadState:
            sanitizeStackForVM(conductor.vm());
            auto lambda = [&] (CurrentThreadState& state) {
                assertIsConductor(GCConductor::Mutator);
                for (;;) {
                    RunCurrentPhaseResult result = runCurrentPhase(GCConductor::Mutator, &state);
                    switch (result) {
                    case RunCurrentPhaseResult::Finished:
                        return;
                    case RunCurrentPhaseResult::Continue:
                        break;
                    case RunCurrentPhaseResult::NeedCurrentThreadState:
                        RELEASE_ASSERT_NOT_REACHED();
                        break;
                    }
                }
            };
            callWithCurrentThreadState(lambda);
            return;
        }
    }
}

auto Collector::runCurrentPhase(GCConductor conn, CurrentThreadState* conductingMutatorState) -> RunCurrentPhaseResult
{
    m_conductingMutatorState = conductingMutatorState;
    m_conductorThread = &Thread::currentSingleton();

    if (conn == GCConductor::Mutator)
        sanitizeStackForVM(m_conductingHeap->vm());

    // If the collector transfers the conn to the mutator, it leaves us in between phases.
    if (!finishChangingPhase(conn)) {
        // A mischevious mutator could repeatedly relinquish the conn back to us. We try to avoid doing
        // this, but it's probably not the end of the world if it did happen.
        dataLogLnIf(CollectorInternal::verbose, "Conn bounce-back.");
        return RunCurrentPhaseResult::Finished;
    }

    bool result = false;
    switch (m_currentPhase.load(std::memory_order_relaxed)) {
    case CollectorPhase::NotRunning:
        result = runNotRunningPhase(conn);
        break;

    case CollectorPhase::Begin:
        result = runBeginPhase(conn);
        break;

    case CollectorPhase::Fixpoint:
        if (!conductingMutatorState && conn == GCConductor::Mutator)
            return RunCurrentPhaseResult::NeedCurrentThreadState;

        result = runFixpointPhase(conn);
        break;

    case CollectorPhase::Concurrent:
        result = runConcurrentPhase(conn);
        break;

    case CollectorPhase::Reloop:
        result = runReloopPhase(conn);
        break;

    case CollectorPhase::End:
        result = runEndPhase(conn);
        break;
    }

    return result ? RunCurrentPhaseResult::Continue : RunCurrentPhaseResult::Finished;
}

NEVER_INLINE bool Collector::runNotRunningPhase(GCConductor conn)
{
    Vector<Heap*, 8> changedHeaps;
    bool shouldBegin;
    {
        Locker locker { *m_threadLock };
        applyAllMembershipChangesWithLock(changedHeaps);
        // If every heap has left, then any pending GC requests have no work left to do.
        if (m_heaps.isEmpty() && hasPendingGCRequestWithLock()) {
            m_requests.clear();
            m_lastServedTicket = m_lastGrantedTicket;
        }
        // A mutator whose heap just left must not begin a collection, since it is no longer in the set.
        shouldBegin = hasPendingGCRequestWithLock() && (conn == GCConductor::Collector || hasHeap(*m_conductingHeap));
        m_hasQueuedRequest.store(hasPendingGCRequestWithLock(), std::memory_order_relaxed);
    }
    for (Heap* heap : changedHeaps)
        ParkingLot::unparkAll(&heap->m_worldState);

    if (!shouldBegin)
        return false;
    return changePhase(conn, CollectorPhase::Begin);
}

NEVER_INLINE bool Collector::runBeginPhase(GCConductor conn)
{
    assertIsConductorWithWorldStopped(conn);
    MonotonicTime startTime = MonotonicTime::now();

    {
        Locker locker { *m_threadLock };
        RELEASE_ASSERT(hasPendingGCRequestWithLock());
        m_currentRequest = m_requests.first();
    }
    dataLogIf(Options::logGC(), "[GC<", *this, ">: START ", gcConductorShortName(conn), " ", capacity() / 1024, "kb ");

    m_beforeGC = MonotonicTime::now();
    CollectionScope scope = decideCollectionScope();

    beginSignpost(scope, conn);
    beginCollectionInEachHeap(conn, scope, startTime);

    if (scope == CollectionScope::Full) {
        m_opaqueRoots.clear();
        m_collectorSlotVisitor->clearMarkStacks();
    }
    RELEASE_ASSERT(m_raceMarkStack->isEmpty());

    // After each heap's beginMarking has determined this collection's marking version.
    setUpVisitors(scope);

    m_parallelMarkersShouldExit = false;

    m_hasStartedHelpers.store(false, std::memory_order_relaxed);
    if (startsHelpersLazily()) {
        if (unsigned maxHelpers = Options::numberOfGCMarkers() - 1) {
            constexpr size_t bytesPerHelper = 16 * MB;
            size_t allocated = totalBytesAllocatedThisCycle();
            size_t bytesToVisit = allocated / 2;
            if (scope == CollectionScope::Full) {
                bytesToVisit = allocated;
                forEachHeap([&](Heap& heap) {
                    bytesToVisit += heap.m_sizeAfterLastCollect;
                });
            }
            std::get<ParallelHelperClient>(m_helperClient).pool().ensureThreads(std::clamp<size_t>(bytesToVisit / bytesPerHelper, 1, maxHelpers));
        }
    } else
        startHelpers();

    m_constraintSet->didStartMarking();

    m_scheduler->beginCollection();
    if (Options::logGC()) [[unlikely]]
        m_scheduler->log();

    SlotVisitor& visitor = *m_collectorSlotVisitor;
    // Marking starts with nothing to drain, so Fixpoint's first iteration runs the root constraints.
    if (!visitor.didReachTermination()) {
        dataLog("Fatal: SlotVisitor should think that GC should terminate before constraint solving, but it does not think this.\n");
        dataLog("visitor.isEmpty(): ", visitor.isEmpty(), "\n");
        dataLog("visitor.collectorMarkStack().isEmpty(): ", visitor.collectorMarkStack().isEmpty(), "\n");
        dataLog("visitor.mutatorMarkStack().isEmpty(): ", visitor.mutatorMarkStack().isEmpty(), "\n");
        dataLog("m_numberOfActiveParallelMarkers: ", m_numberOfActiveParallelMarkers, "\n");
        dataLog("m_sharedCollectorMarkStack->isEmpty(): ", m_sharedCollectorMarkStack->isEmpty(), "\n");
        dataLog("m_sharedMutatorMarkStack->isEmpty(): ", m_sharedMutatorMarkStack->isEmpty(), "\n");
        dataLog("visitor.didReachTermination(): ", visitor.didReachTermination(), "\n");
        RELEASE_ASSERT_NOT_REACHED();
    }

    return changePhase(conn, CollectorPhase::Fixpoint);
}

void Collector::beginCollectionInEachHeap(GCConductor conn, CollectionScope scope, MonotonicTime startTime)
{
    HeapVersion markingVersion = m_heaps.first()->objectSpace().markingVersion();
    forEachHeap([&](Heap& heap) {
        assertIsConductorWithWorldStopped(conn);
        // SlotVisitor caches one marking version and uses it for every heap, so they must all have the
        // same one. A heap that joined after the others have collected can take their version. That is
        // safe only because it has never been collected: all of its blocks are still at nullVersion,
        // which no heap's marking version ever equals.
        // Note: This will need to change if we ever have alternating local and global collections.
        if (heap.objectSpace().markingVersion() != markingVersion)
            heap.objectSpace().adoptMarkingVersion(markingVersion);
        heap.m_currentGCStartTime = startTime;
#if USE(BUN_JSC_ADDITIONS)
        heap.m_currentGCStartApproximateTime = ApproximateTime::now();
        // Accumulated across collections, so a mutator that works steadily but is collected often (each cycle small) still
        // reads as active; only a genuinely quiet stretch leaves the stamp to age.
        heap.m_bytesAllocatedSinceLastActiveCollection += heap.totalBytesAllocatedThisCycle();
        if (heap.m_bytesAllocatedSinceLastActiveCollection > Options::optimizedCodeAgingQuietAllocationMB() * MB) {
            heap.m_bytesAllocatedSinceLastActiveCollection = 0;
            heap.m_lastActiveCollectionTime.store(heap.m_currentGCStartApproximateTime, std::memory_order_relaxed);
        }
#endif
        if (!Options::seedOfVMRandomForFuzzer())
            heap.vm().random().setSeed(cryptographicallyRandomNumber<uint32_t>());
        // The previous collection's epilogue must have run before starting the next collection.
        RELEASE_ASSERT(!heap.needCollectionEpilogue());
        heap.willStartCollection(scope);
        heap.beginMarking();
    });
}

void Collector::createParallelSlotVisitors()
{
    Locker locker { m_parallelSlotVisitorLock };
    for (unsigned i = 0; i < m_numberOfParallelSlotVisitors; ++i) {
        std::unique_ptr<SlotVisitor> visitor = makeUnique<SlotVisitor>(*this, toASCIICString("P", i + 1));
        m_availableParallelSlotVisitors.append(visitor.get());
        m_parallelSlotVisitors.append(WTF::move(visitor));
    }
}

void Collector::setUpVisitors(CollectionScope scope)
{
    if (m_parallelSlotVisitors.isEmpty() && !(startsHelpersLazily() && hasAddressSpaceLimit()))
        createParallelSlotVisitors();
    HeapVersion markingVersion = m_heaps.first()->objectSpace().markingVersion();
    bool isAnalyzingHeap = false;
    bool validatesCellVisits = false;
    forEachHeap([&](Heap& heap) {
        ASSERT(heap.objectSpace().markingVersion() == markingVersion);
        if (heap.vm().isAnalyzingHeap())
            isAnalyzingHeap = true;
        validatesCellVisits |= heap.validatesCellVisits();
    });
    forEachSlotVisitor(
        [&](SlotVisitor& visitor) {
            visitor.didStartMarking(scope, markingVersion, isAnalyzingHeap, validatesCellVisits);
        });
    if (Options::verifyGC()) [[unlikely]] {
        m_verifierSlotVisitor = makeUnique<VerifierSlotVisitor>(*this);
        m_verifierSlotVisitor->didStartMarking(scope, isAnalyzingHeap);
    }
}

bool Collector::isNotRunning() const
{
    return m_currentPhase == CollectorPhase::NotRunning && m_nextPhase == CollectorPhase::NotRunning && !m_hasQueuedRequest.load(std::memory_order_relaxed);
}

bool Collector::canSkipMarking()
{
    if (!Options::runsCompiledImage())
        return false;
    bool result = true;
    forEachHeap([&](Heap& heap) {
        result &= heap.canSkipMarking();
    });
    return result;
}

void Collector::startHelpers()
{
#if ENABLE(AOT)
    if (AOT::RuntimeHooks::isInNoHelperThreadsScope())
        return;
#endif
    if (startsHelpersLazily() && (hasAddressSpaceLimit() || m_parallelSlotVisitors.isEmpty() || m_collectionsWithoutHelpers.load(std::memory_order_relaxed)))
        return;
    if (m_hasStartedHelpers.exchange(true))
        return;
    RELEASE_ASSERT(!m_parallelMarkersShouldExit);

    WTF::switchOn(m_helperClient,
        [&](ParallelHelperClient& client) {
            client.setFunction([this] {
                // A helper of this pool does not leave: SlotVisitor::drainFromShared.
                runParallelMarkingHelper();
            });
        },
        [&](std::unique_ptr<ParallelMarkingClient>& client) {
            HelperThreadPool::singleton().setDemand(*client, m_parallelSlotVisitors.size());
        });
}

bool Collector::waitsForMutatorToPoll() const
{
    if (m_currentPhase.load(std::memory_order_relaxed) != CollectorPhase::Concurrent)
        return false;
    // The heaps of a Collector change only between collections, and a helper is in one.
    for (Heap* heap : m_heaps) {
        if (heap->m_worldState.load() & Heap::mutatorHasConnBit)
            return true;
    }
    return false;
}

void Collector::helperWillLeave(const AbstractLocker&)
{
    // The helpers leave one behind the other: what lets one leave is the same for all, and the one that found it has
    // notified the others. The first to leave takes the demand away, so that the pool sends no thread here in place of one
    // that left.
    if (std::exchange(m_helpersHaveLeft, true))
        return;
    // The lock order is m_markingMutex, then the lock of the pool, which is a leaf: as in startHelpers() under
    // SlotVisitor::donateAll().
    HelperThreadPool::singleton().setDemand(*std::get<std::unique_ptr<ParallelMarkingClient>>(m_helperClient), 0);
}

void Collector::recallHelpersSlow()
{
    m_helpersHaveLeft = false;
    HelperThreadPool::singleton().setDemand(*std::get<std::unique_ptr<ParallelMarkingClient>>(m_helperClient), m_parallelSlotVisitors.size());
}

bool Collector::runParallelMarkingHelper()
{
    SlotVisitor* visitor;
    {
        Locker locker { m_parallelSlotVisitorLock };
        RELEASE_ASSERT_WITH_MESSAGE(!m_availableParallelSlotVisitors.isEmpty(), "Parallel SlotVisitors are allocated apriori");
        visitor = m_availableParallelSlotVisitors.takeLast();
    }

    SlotVisitor::SharedDrainResult result;
    {
        GCThreadTypeScope gcThreadTypeScope(GCThreadType::Helper);
#if ENABLE(AOT)
        AOT::HeapHooks::willWorkOnThisThread(heap().vm());
#endif
        ParallelModeEnabler parallelModeEnabler(*visitor);
        result = visitor->drainFromShared(SlotVisitor::HelperDrain);
    }

    {
        Locker locker { m_parallelSlotVisitorLock };
        m_availableParallelSlotVisitors.append(visitor);
    }
    return result != SlotVisitor::SharedDrainResult::Left;
}

NEVER_INLINE bool Collector::runFixpointPhase(GCConductor conn)
{
    assertIsConductorWithWorldStopped(conn);
    RELEASE_ASSERT_IMPLIES(conn == GCConductor::Mutator, m_conductingMutatorState);

    SlotVisitor& visitor = *m_collectorSlotVisitor;

    dataLogIf(Options::logGC(), "v=", bytesMarked() / 1024, "kb (", bytesMarkedPerVisitorDump(), ") o=", m_opaqueRoots.size(), " b=", barriersExecuted(), " ");

    if (visitor.didReachTermination()) {
        m_opaqueRoots.deleteOldTables();

        m_scheduler->didReachTermination();

        assertMarkStacksEmpty();

        // FIXME: Take m_mutatorHadAccessSinceLastStop into account when scheduling constraints. Most likely,
        // we don't have to execute root constraints again unless the mutator did run. At a
        // minimum, we could use this for work estimates - but it's probably more than just an
        // estimate.
        // https://bugs.webkit.org/show_bug.cgi?id=166828

        // Wondering what this does? Look at Heap::createCoreConstraints(). The DOM and others can also
        // add their own using Heap::addMarkingConstraint().
        bool converged = canSkipMarking() || m_constraintSet->executeConvergence(visitor);

        // FIXME: The visitor.isEmpty() check is most likely not needed.
        // https://bugs.webkit.org/show_bug.cgi?id=180310
        if (converged && visitor.isEmpty()) {
            assertMarkStacksEmpty();
            if (Options::runsCompiledImage()) {
                Locker locker { m_markingMutex };
                m_deferredRootRegions.clear();
            }
            return changePhase(conn, CollectorPhase::End);
        }

        m_scheduler->didExecuteConstraints();

        if (Options::runsCompiledImage()) {
            Locker locker { m_markingMutex };
            if (!m_deferredRootRegions.isEmpty()) {
                startHelpers();
                m_markingConditionVariable.notifyOne();
            }
        }
    }

    dataLogIf(Options::logGC(), visitor.collectorMarkStack().size(), "+", mutatorMarkStacksSize() + visitor.mutatorMarkStack().size(), " ");

    {
        ParallelModeEnabler enabler(visitor);
        visitor.drainInParallel(m_scheduler->timeToResume());
    }

    m_scheduler->synchronousDrainingDidStall();

    // This is kinda tricky. The termination check looks at:
    //
    // - Whether the marking threads are active. If they are not, this means that the marking threads'
    //   SlotVisitors are empty.
    // - Whether the collector's slot visitor is empty.
    // - Whether the shared mark stacks are empty.
    //
    // This doesn't have to check the mutator SlotVisitor because that one becomes empty after every GC
    // work increment, so it must be empty now.
    if (visitor.didReachTermination())
        return true; // This is like relooping to the top of runFixpointPhase().

    if (!m_scheduler->shouldResume())
        return true;

    m_scheduler->willResume();

    if (Options::logGC()) [[unlikely]] {
        double thisPauseMS = (MonotonicTime::now() - m_stopTime).milliseconds();
        dataLog("p=", thisPauseMS, "ms (max ", maxPauseMS(thisPauseMS), ")...]\n");
    }

    // Forgive the mutator for its past failures to keep up.
    // FIXME: Figure out if moving this to different places results in perf changes.
    forEachHeap([](Heap& heap) {
        heap.m_incrementBalance = 0;
    });

    return changePhase(conn, CollectorPhase::Concurrent);
}

NEVER_INLINE bool Collector::runConcurrentPhase(GCConductor conn)
{
    SlotVisitor& visitor = *m_collectorSlotVisitor;

    switch (conn) {
    case GCConductor::Mutator: {
        if (m_conductorMarksInConcurrentPhase) [[unlikely]] {
            {
                ParallelModeEnabler enabler(visitor);
                visitor.drainInParallel(m_scheduler->timeToStop());
            }
            return changePhase(conn, CollectorPhase::Reloop);
        }

        // When the mutator has the conn, we poll runConcurrentPhase() on every time someone says
        // stopIfNecessary(), so on every allocation slow path. When that happens we poll if it's time
        // to stop and do some work.
        if (visitor.didReachTermination()
            || m_scheduler->shouldStop())
            return changePhase(conn, CollectorPhase::Reloop);

        // We could be coming from a collector phase that stuffed our SlotVisitor, so make sure we donate
        // everything. This is super cheap if the SlotVisitor is already empty.
        visitor.donateAll();
        return false;
    }
    case GCConductor::Collector: {
        unsigned worldState = heap().m_worldState.load();
        // FIXME: Heap access is only a proxy for whether the mutator's thread wants a core: a JSC API client drops
        // access with the JSLock and may then run native code. And the choice below holds until this drain returns,
        // even if the mutator takes or releases access meanwhile.
        bool mutatorIsRunningWithHeapAccess = (worldState & Heap::hasAccessBit) && !(worldState & Heap::mutatorWaitingBit);
        {
            ParallelModeEnabler enabler(visitor);
            // If the mutator is running, don't compete for a core. Helpers that start lazily may never start: this thread marks then.
            if (Options::numberOfGCMarkers() > 1 && !startsHelpersLazily() && mutatorIsRunningWithHeapAccess)
                visitor.drainInParallelPassively(m_scheduler->timeToStop());
            else
                visitor.drainInParallel(m_scheduler->timeToStop());
        }
        return changePhase(conn, CollectorPhase::Reloop);
    } }

    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

NEVER_INLINE bool Collector::runReloopPhase(GCConductor conn)
{
    assertIsConductorWithWorldStopped(conn);
    dataLogIf(Options::logGC(), "[GC<", *this, ">: ", gcConductorShortName(conn), " ");

    m_scheduler->didStop();

    if (Options::logGC()) [[unlikely]]
        m_scheduler->log();

    return changePhase(conn, CollectorPhase::Fixpoint);
}

NEVER_INLINE bool Collector::runEndPhase(GCConductor conn)
{
    assertIsConductorWithWorldStopped(conn);
    m_scheduler->endCollection();

    assertMarkStacksEmpty();
    RELEASE_ASSERT(m_raceMarkStack->isEmpty());

    // Each heap's End step reads these counts, so flush them now.
    forEachSlotVisitor(
        [&](SlotVisitor& visitor) {
            visitor.flushBytesMarked();
            visitor.flushExtraMemoryVisited();
        });

    endCollectionInEachHeap(conn);

    forEachSlotVisitor(
        [&](SlotVisitor& visitor) {
            visitor.reset();
        });

    m_afterGC = MonotonicTime::now();

    // Upstream removed this callback as unused (322293@main). Bun sets it (JSC__VM__collectAsyncIdle).
    if (m_currentRequest.didFinishEndPhase)
        RefPtr { m_currentRequest.didFinishEndPhase }->run();

    if (Options::logGC()) [[unlikely]] {
        double thisPauseMS = (m_afterGC - m_stopTime).milliseconds();
        dataLog("p=", thisPauseMS, "ms (max ", maxPauseMS(thisPauseMS), "), cycle ", (m_afterGC - m_beforeGC).milliseconds(), "ms END]\n");
    }

    {
        Locker locker { *m_threadLock };
        m_requests.removeFirst();
        m_lastServedTicket++;
        m_hasQueuedRequest.store(hasWorkWithLock(), std::memory_order_relaxed);
        forEachHeap([](Heap& heap) {
            heap.clearMutatorWaiting();
        });
    }
    forEachHeap([](Heap& heap) {
        ParkingLot::unparkAll(&heap.m_worldState);
    });

    dataLogLnIf(Options::logGC(), "GC END!");
    endSignpost();

    forEachHeap([&](Heap& heap) {
        assertIsConductorWithWorldStopped(conn);
        heap.setNeedCollectionEpilogue();
        heap.recordCollectionTime(m_afterGC - m_beforeGC);
    });
    return changePhase(conn, CollectorPhase::NotRunning);
}

void Collector::endCollectionInEachHeap(GCConductor conn)
{
    // Marking has converged with the world stopped, so no mark bit changes from here on. The marking helpers
    // have not exited: they wait idle in drainFromShared() until told to exit below.
    forEachHeap([&](Heap& heap) {
        assertIsConductorWithWorldStopped(conn);
        ASSERT(heap.m_mutatorMarkStack->isEmpty() || heap.canSkipMarking());

        // Executing CodeBlocks keep writing their profiles without barriers after this collection. Remembering
        // them makes the next collection reconcile those profiles even if it is an Eden collection.
        heap.rememberExecutingAndCompilingCodeBlocks();
        heap.endMarking();
    });

    // Verify after every heap has finished marking, but before any heap prunes. Pruning applies the marking results
    // to the heap, and the constraints would then see different heap state.
    if (m_verifierSlotVisitor) [[unlikely]]
        verifyGC();

    forEachHeap([&](Heap& heap) {
        assertIsConductorWithWorldStopped(conn);
        heap.verifyHeapAfterMarking();
    });

    // Waiting helpers pick this up through runTaskInParallel(), so it must run before they exit. Their concurrent
    // isMarked() reads are safe because mark bits are final.
    forEachHeap([&](Heap& heap) {
        assertIsConductorWithWorldStopped(conn);
        // Bun: a heap that can skip marking prunes nothing (Heap::pruneDeadReferences), and where the collection skipped
        // marking no stack was scanned, so the strings that a stack still refers to are not known.
        if (heap.canSkipMarking())
            return;
        heap.reconcileCodeBlockOwnDataInParallel();
        heap.reconcileWeakReferencesInParallel();
        heap.destroyRetainedStringsInParallel();
        heap.sweepArrayBuffersInParallel();
    });

    {
        Locker locker { m_markingMutex };
        // Stop dispatching helpers first, so that one which returns below is not handed this client again.
        // Bun: with the lock, as every change of the demand behind startHelpers(). This one is the last of the collection.
        if (auto* parallelMarkingClient = std::get_if<std::unique_ptr<ParallelMarkingClient>>(&m_helperClient)) {
            m_helpersHaveLeft = false;
            HelperThreadPool::singleton().setDemand(**parallelMarkingClient, 0);
        }
        m_parallelMarkersShouldExit = true;
        m_markingConditionVariable.notifyAll();
    }
    WTF::switchOn(m_helperClient,
        [](ParallelHelperClient& client) {
            client.finish();
        },
        [](std::unique_ptr<ParallelMarkingClient>& client) {
            HelperThreadPool::singleton().waitUntilIdle(*client);
        });

    // Every helper has returned its SlotVisitor and none can be dispatched again, so only the conductor runs from here.
    forEachHeap([&](Heap& heap) {
        assertIsConductorWithWorldStopped(conn);
        heap.pruneDeadReferences();
        heap.prepareForAllocation();
        heap.didFinishCollection();
    });
}

bool Collector::changePhase(GCConductor conn, CollectorPhase nextPhase)
{
    checkIsConductor(conn);

    m_lastPhase = m_currentPhase;
    m_nextPhase = nextPhase;

    return finishChangingPhase(conn);
}

// Returns false only when the collector thread conducts and cannot stop the mutator because it holds heap access. The
// mutator is handed the conn instead, and finishes the transition at its next poll.
NEVER_INLINE bool Collector::finishChangingPhase(GCConductor conn)
{
    checkIsConductor(conn);

    if (m_nextPhase == m_currentPhase.load(std::memory_order_relaxed))
        return true;

    dataLogLnIf(CollectorInternal::verbose, conn, ": Going to phase: ", m_nextPhase, " (from ", m_currentPhase.load(), ")");

    m_phaseVersion++;

    bool suspendedBefore = worldShouldBeSuspended(m_currentPhase);
    bool suspendedAfter = worldShouldBeSuspended(m_nextPhase);

    if (suspendedBefore != suspendedAfter) {
        if (suspendedBefore) {
            RELEASE_ASSERT(!suspendedAfter);
            // End sets the epilogue bit just before resuming into NotRunning, and nothing else sets it during a collection.
            RELEASE_ASSERT(heap().needCollectionEpilogue() == (m_currentPhase == CollectorPhase::End));

            resumeThePeriphery(conn);
            if (conn == GCConductor::Collector)
                heap().resumeTheMutator();
            else {
                // For thread-safety analysis: the conductor role does not carry the conducting heap's access.
                heap().assertIsAccessHolder();
                heap().handleNeedCollectionEpilogue();
            }
        } else {
            RELEASE_ASSERT(!suspendedBefore);
            RELEASE_ASSERT(suspendedAfter);
            // FIXME: Stopping the mutators of several heaps is not implemented yet.
            RELEASE_ASSERT(m_heaps.size() <= 1);

            if (conn == GCConductor::Collector) {
                heap().waitWhileNeedCollectionEpilogue();
                if (!heap().stopTheMutator()) {
                    dataLogLnIf(CollectorInternal::verbose, "Returning false.");
                    // Bun: the helpers that wait with nothing to do waited for this thread. They now wait for a mutator to
                    // poll, and leave (SlotVisitor::drainFromShared).
                    Locker locker { m_markingMutex };
                    if (m_numberOfWaitingParallelMarkers)
                        m_markingConditionVariable.notifyAll();
                    return false;
                }
            } else {
                sanitizeStackForVM(heap().vm());
                // A mutator runs any pending epilogue before it starts conducting, and only End sets the bit.
                RELEASE_ASSERT(!heap().needCollectionEpilogue());
            }
            stopThePeriphery(conn);
        }
    }

    m_currentPhase.store(m_nextPhase, std::memory_order_relaxed);
    return true;
}

void Collector::stopThePeriphery(GCConductor conn)
{
    m_isCompilerThreadsSuspended = suspendCompilerThreads();
    forEachHeap([&](Heap& heap) {
        assertIsConductor(conn);
        unsigned worldState = heap.m_worldState.load();
        if (&heap == m_conductingHeap)
            RELEASE_ASSERT(worldState & Heap::mutatorHasConnBit, worldState);
        else
            RELEASE_ASSERT(worldState & Heap::stoppedBit, worldState);
        heap.stopThePeriphery();
    });
    m_collectorSlotVisitor->setMutatorsAreStopped(true);
#if ASSERT_ENABLED
    m_worldIsStopped = true;
#endif

    m_stopTime = MonotonicTime::now();
}

NEVER_INLINE void Collector::resumeThePeriphery(GCConductor conn)
{
#if ASSERT_ENABLED
    m_worldIsStopped = false;
#endif
    forEachHeap([&](Heap& heap) {
        assertIsConductor(conn);
        heap.resumeThePeriphery();
    });
    // Before any mutator runs again.
    m_collectorSlotVisitor->setMutatorsAreStopped(false);

#if USE(BUN_JSC_ADDITIONS) && OS(WINDOWS)
    // A thread that never blocks keeps its core for a whole quantum, which is long on Windows Server, while one that just
    // woke waits for it. The wait that was here until 323742@main yielded once, so such a thread gave way at each collection.
    Thread::yield();
#endif

    if (std::exchange(m_isCompilerThreadsSuspended, false))
        resumeCompilerThreads();
}

bool Collector::suspendCompilerThreads()
{
#if ENABLE(JIT)
    if (!Options::useJIT())
        return false;
    // The worklist is process-wide, so one heap's active plans are enough to need every compiler thread suspended.
    if (std::ranges::none_of(m_heaps, [](Heap* heap) { return heap->vm().numberOfActiveJITPlans(); }))
        return false;
    JITWorklist::ensureGlobalWorklist().suspendAllThreads();
    return true;
#else
    return false;
#endif
}

void Collector::resumeCompilerThreads()
{
#if ENABLE(JIT)
    JITWorklist::ensureGlobalWorklist().resumeAllThreads();
#endif
}

auto Collector::requestMembershipChange(MembershipChange&& change) -> MembershipChange::Ticket
{
    change.heap->assertIsAccessHolder();
    Locker locker { *m_threadLock };
    auto ticket = ++m_lastRequestedMembershipChange;
    // If the Collector is idle, apply the change now: no collection can start while this thread holds the lock. This
    // way, a heap joining its own Collector never starts that Collector's thread.
    if (isIdleWithLock()) {
        applyMembershipChangeWithLock(change);
        ++m_lastAppliedMembershipChange;
        return ticket;
    }
    m_membershipChanges.append(WTF::move(change));
    m_hasQueuedRequest.store(true, std::memory_order_relaxed);
    // A mutator that has the conn applies the change at its next poll, and otherwise the collector thread does.
    if (!anyMutatorHasConnWithLock())
        m_threadCondition->notifyOne(locker);
    return ticket;
}

bool Collector::isIdleWithLock()
{
    return !m_threadIsWorking && !hasWorkWithLock() && !anyMutatorHasConnWithLock();
}

void Collector::applyAllMembershipChangesWithLock(Vector<Heap*, 8>& changedHeaps)
{
    while (!m_membershipChanges.isEmpty()) {
        auto& change = m_membershipChanges.first();
        Heap& heap = *change.heap;
        applyMembershipChangeWithLock(change);
        heap.clearMutatorWaiting();
        changedHeaps.append(&heap);
        m_membershipChanges.removeFirst();
        ++m_lastAppliedMembershipChange;
    }
}

void Collector::applyMembershipChangeWithLock(MembershipChange& change)
{
    // An idle Collector's requester, or the conductor.
    ASSERT(change.heap->currentThreadIsAccessHolder() || currentThreadIsConductor());
    RELEASE_ASSERT(m_currentPhase == CollectorPhase::NotRunning);
    Heap& heap = *change.heap;
    switch (change.kind) {
    case MembershipChange::Kind::Join:
        for (auto& constraint : heap.createCoreConstraints())
            m_constraintSet->add(heap, WTF::move(constraint));
        m_heaps.append(&heap);
        break;
    case MembershipChange::Kind::Leave: {
        m_constraintSet->remove(heap);
        bool removed = m_heaps.removeFirst(&heap);
        RELEASE_ASSERT(removed);
        break;
    }
    case MembershipChange::Kind::AddConstraint:
        m_constraintSet->add(heap, WTF::move(change.constraint));
        break;
    }
}

// Only the conducting heap's mutator has the conn, and none does while the collector thread conducts.
void Collector::checkIsConductor(GCConductor conn)
{
    RELEASE_ASSERT_IMPLIES(conn == GCConductor::Mutator, m_conductingHeap);
    forEachHeap([&](Heap& heap) {
        heap.checkConn(conn == GCConductor::Mutator && &heap == m_conductingHeap ? GCConductor::Mutator : GCConductor::Collector);
    });
    if (conn == GCConductor::Mutator)
        ASSERT(m_conductingHeap->currentThreadAcquiredAccess());
    else
        assertIsCollectorThread();
}

#if ASSERT_ENABLED
void Collector::assertIsConductor(GCConductor conn)
{
    checkIsConductor(conn);
}

void Collector::assertIsConductorWithWorldStopped(GCConductor conn)
{
    assertIsConductor(conn);
    ASSERT(worldShouldBeSuspended(m_currentPhase));
    ASSERT(m_worldIsStopped);
}

void Collector::assertIsCollectorThread() const
{
    ASSERT(m_collectorThreadUID.loadRelaxed() == Thread::currentSingleton().uid());
}

void Collector::assertIsConductorOrHelper() const
{
    ASSERT(currentThreadIsConductor() || Thread::currentSingleton().gcThreadType() == GCThreadType::Helper);
}

void Collector::assertIsMarkerWithWorldStopped() const
{
    ASSERT(m_worldIsStopped);
    assertIsConductorOrHelper();
}

bool Collector::currentThreadIsConductor() const
{
    if (m_conductingHeap)
        return m_conductingHeap->currentThreadAcquiredAccess();
    return m_collectorThreadUID.loadRelaxed() == Thread::currentSingleton().uid();
}
#endif


bool Collector::anyMutatorHasConnWithLock()
{
    for (Heap* heap : m_heaps) {
        if (heap->m_worldState.load() & Heap::mutatorHasConnBit)
            return true;
    }
    return false;
}

void Collector::dump(PrintStream& out) const
{
    // A collection of one heap is named by that heap, as in Heap's own log lines. Every set of several
    // heaps is the set of all heaps.
    if (m_heaps.size() == 1)
        out.print(RawPointer(m_heaps.first()));
    else
        out.print("all");
}

// FIXME: SUPPRESS_NODELETE shouldn't be necessary here and below. The lambdas destruct nothing; the checker just
// cannot see through a lambda.
SUPPRESS_NODELETE size_t Collector::totalBytesAllocatedThisCycle()
{
    size_t result = 0;
    forEachHeap([&](Heap& heap) {
        result += heap.totalBytesAllocatedThisCycle();
    });
    return result;
}

SUPPRESS_NODELETE size_t Collector::totalMaxEdenSize()
{
    size_t result = 0;
    forEachHeap([&](Heap& heap) {
        result += heap.effectiveMaxEdenSize();
    });
    return result;
}

size_t Collector::bytesMarked()
{
    size_t result = 0;
    forEachSlotVisitor(
        [&] (SlotVisitor& visitor) {
            result += visitor.bytesMarked();
        });
    return result;
}

UTF8CString Collector::bytesMarkedPerVisitorDump()
{
    // Every heap's mutator visitor has the same name, so their counts are summed.
    HashMap<ASCIICString, size_t> visitMap;
    forEachSlotVisitor(
        [&](SlotVisitor& visitor) {
            visitMap.add(visitor.codeName(), 0).iterator->value += visitor.bytesMarked() / 1024;
        });
    return sortedMapDump(visitMap, std::less<>(), ":"_s, " "_s);
}

size_t Collector::capacity()
{
    size_t result = 0;
    forEachHeap([&](Heap& heap) {
        result += heap.capacity();
    });
    return result;
}

uintptr_t Collector::barriersExecuted()
{
    uintptr_t result = 0;
    forEachHeap([&](Heap& heap) {
        result += heap.m_barriersExecuted;
    });
    return result;
}

size_t Collector::mutatorMarkStacksSize()
{
    size_t result = 0;
    forEachHeap([&](Heap& heap) {
        result += heap.m_mutatorMarkStack->size();
    });
    return result;
}

void Collector::beginSignpost(CollectionScope scope, GCConductor conn)
{
    ++m_signpostVersion;
    if (!Options::useGCSignpost()) [[likely]]
        return;
    StringPrintStream stream;
    stream.print("GC:(", *this, "),mode:(", scope, "),version:(", m_signpostVersion, "),conn:(", gcConductorShortName(conn), "),capacity(", capacity() / 1024, "kb)");
    m_signpostMessage = stream.toUTF8CString();
    WTFBeginSignpost(this, JSCGarbageCollector, "%" PUBLIC_LOG_STRING, m_signpostMessage.isNull() ? "(nullptr)"_s : m_signpostMessage);
}

void Collector::endSignpost()
{
    if (!Options::useGCSignpost()) [[likely]]
        return;
    WTFEndSignpost(this, JSCGarbageCollector, "%" PUBLIC_LOG_STRING, m_signpostMessage.isNull() ? "(nullptr)"_s : m_signpostMessage);
    m_signpostMessage = { };
}

void Collector::runTaskInParallel(RefPtr<SharedTask<void(SlotVisitor&)>> task)
{
    unsigned initialRefCount = task->refCount();
    {
        Locker locker { m_markingMutex };
        m_bonusVisitorTask = task;
        recallHelpers(locker);
        m_markingConditionVariable.notifyAll();
    }

    task->run(*m_collectorSlotVisitor);

    {
        Locker locker { m_markingMutex };
        m_bonusVisitorTask = nullptr;

        // The constraint solver expects return of this function to imply termination of the task in all
        // threads. This ensures that property.
        while (task->refCount() > initialRefCount)
            m_bonusVisitorTaskConditionVariable.wait(m_markingMutex);
    }
}

void Collector::verifyGC()
{
    verifierMark();
    VerifierSlotVisitor& visitor = *m_verifierSlotVisitor;
    RELEASE_ASSERT(visitor.doneMarking());

    visitor.forEachLiveCell([&](HeapCell* cell) {
        Heap& heap = *cell->heap();
        if (heap.isMarked(cell))
            return;

        dataLogLn("\n" "GC Verifier: ERROR cell ", RawPointer(cell), " was not marked");
        if (Options::verboseVerifyGC()) [[unlikely]]
            visitor.dumpMarkerData(cell);
        RELEASE_ASSERT(heap.isMarked(cell));
    });

    if (MarkedBlockCage::isRequired()) {
        forEachHeap([](Heap& heap) {
            AlignedMemoryAllocator* cagedAllocator = heap.cagedAllocator.get();
            MarkedBlockCage& cage = heap.cage();
            heap.objectSpace().forEachSubspace([&](Subspace& subspace) {
                RELEASE_ASSERT(!isJSCellKind(subspace.attributes().cellKind) || subspace.alignedMemoryAllocator() == cagedAllocator || subspace.alignedMemoryAllocator() == heap.structureAllocator.get());
                return IterationStatus::Continue;
            });
            heap.objectSpace().forEachBlock([&](MarkedBlock::Handle* block) {
                RELEASE_ASSERT(block->alignedMemoryAllocator() != cagedAllocator || cage.contains(&block->block()));
            });
            for (PreciseAllocation* allocation : heap.objectSpace().preciseAllocations())
                RELEASE_ASSERT(allocation->subspace()->alignedMemoryAllocator() != cagedAllocator || cage.contains(allocation->cell()));
        });
    }

    if (!m_keepVerifierSlotVisitor)
        clearVerifierSlotVisitor();
}

void Collector::verifierMark()
{
    RELEASE_ASSERT(!m_isMarkingForGCVerifier);
    forEachHeap([](Heap& heap) {
        RELEASE_ASSERT(heap.m_collectionScope);
    });
    m_isMarkingForGCVerifier = true;

    VerifierSlotVisitor& visitor = *m_verifierSlotVisitor;
    do {
        while (!visitor.isEmpty())
            visitor.drain();
        m_constraintSet->executeAllSynchronously(visitor);
        visitor.executeConstraintTasks();
    } while (!visitor.isEmpty());

    visitor.setDoneMarking();

    m_isMarkingForGCVerifier = false;
}

void Collector::clearVerifierSlotVisitor()
{
    m_verifierSlotVisitor = nullptr;
    m_keepVerifierSlotVisitor = false;
}

void Collector::dumpVerifierMarkerData(HeapCell* cell)
{
    if (!Options::verifyGC())
        return;

    if (!cell->heap()->isMarked(cell)) {
        dataLogLn("\n" "GC Verifier: cell ", RawPointer(cell), " was not marked by SlotVisitor");
        return;
    }

    // Use VerifierSlotVisitorScope to keep it live.
    RELEASE_ASSERT(m_verifierSlotVisitor && !m_isMarkingForGCVerifier);
    VerifierSlotVisitor& visitor = *m_verifierSlotVisitor;
    RELEASE_ASSERT(visitor.doneMarking());

    if (!visitor.isMarked(cell)) {
        dataLogLn("\n" "GC Verifier: ERROR cell ", RawPointer(cell), " was not marked by VerifierSlotVisitor");
        return;
    }

    dataLogLn("\n" "GC Verifier: Found marked cell ", RawPointer(cell), " with MarkerData:");
    visitor.dumpMarkerData(cell);
}

void Collector::startCollectingContinuously()
{
    if (m_collectContinuouslyThread)
        return;

    m_collectContinuouslyThread = Thread::create(
        "JSC DEBUG Continuous GC"_s,
        [this] () {
            MonotonicTime initialTime = MonotonicTime::now();
            Seconds period = Seconds::fromMilliseconds(Options::collectContinuouslyPeriodMS());
#if OS(WINDOWS)
            // ThreadCondition::timedWait() rounds its timeout down to whole milliseconds and returns at once for zero, so no wait is shorter than 1 ms.
            constexpr Seconds shortestWait = 1_ms;
#else
            constexpr Seconds shortestWait = 0_s;
#endif
            while (true) {
                Locker locker { m_collectContinuouslyLock };
                {
                    Locker locker { *m_threadLock };
                    if (!hasPendingGCRequestWithLock() && !m_heaps.isEmpty()) {
                        m_requests.append(std::nullopt);
                        m_hasQueuedRequest.store(true, std::memory_order_relaxed);
                        m_lastGrantedTicket++;
                        m_threadCondition->notifyOne(locker);
                    }
                }

                Seconds elapsed = MonotonicTime::now() - initialTime;
                Seconds elapsedInPeriod = elapsed % period;
                MonotonicTime timeToWakeUp = std::max(
                    initialTime + elapsed - elapsedInPeriod + period,
                    initialTime + elapsed + 2 * shortestWait);
                while (!hasElapsed(timeToWakeUp - shortestWait) && !m_shouldStopCollectingContinuously) {
                    m_collectContinuouslyCondition.waitUntil(
                        m_collectContinuouslyLock, timeToWakeUp);
                }
                if (m_shouldStopCollectingContinuously)
                    break;
            }
        }, ThreadType::GarbageCollection);
}

void Collector::stopCollectingContinuously()
{
    if (!m_collectContinuouslyThread)
        return;

    {
        Locker locker { m_collectContinuouslyLock };
        m_shouldStopCollectingContinuously = true;
        m_collectContinuouslyCondition.notifyOne();
    }
    RefPtr { m_collectContinuouslyThread }->waitForCompletion();
    m_collectContinuouslyThread = nullptr;
}

} // namespace JSC
