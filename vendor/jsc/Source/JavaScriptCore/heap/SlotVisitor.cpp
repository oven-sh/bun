/*
 * Copyright (C) 2012-2023 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "SlotVisitor.h"

#include "CellContainerInlines.h"
#include "CellVisitValidator.h"
#include "Collector.h"
#include "ConservativeRoots.h"
#include "FastMarkAppender.h"
#include "GCSegmentedArrayInlines.h"
#include "HeapAnalyzer.h"
#include "HeapCellInlines.h"
#include "InlineCellVisits.h"
#include "IntegrityInlines.h"
#include "JSArray.h"
#include "JSCellInlines.h"
#include "JSString.h"
#include "MarkingConstraintSolver.h"
#include "SlotVisitorInlines.h"
#include "StopIfNecessaryTimer.h"
#include "VM.h"
#include <wtf/ListDump.h>
#include <wtf/Lock.h>
#include <wtf/Scope.h>
#include <wtf/StdLibExtras.h>
#include <wtf/TZoneMallocInlines.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

WTF_MAKE_TZONE_ALLOCATED_IMPL(SlotVisitor);

#if ENABLE(GC_VALIDATION)
static void validate(JSCell* cell)
{
    RELEASE_ASSERT(cell);

    if (!cell->structure()) {
        dataLogF("cell at %p has a null structure\n" , cell);
        CRASH();
    }

    // Both the cell's structure, and the cell's structure's structure should be the Structure Structure.
    // I hate this sentence.
    if (cell->structure()->structure()->JSCell::classInfo() != cell->structure()->JSCell::classInfo()) {
        const char* parentClassName = 0;
        const char* ourClassName = 0;
        if (cell->structure()->structure() && cell->structure()->structure()->JSCell::classInfo())
            parentClassName = cell->structure()->structure()->JSCell::classInfo()->className;
        if (cell->structure()->JSCell::classInfo())
            ourClassName = cell->structure()->JSCell::classInfo()->className;
        dataLogF("parent structure (%p <%s>) of cell at %p doesn't match cell's structure (%p <%s>)\n",
            cell->structure()->structure(), parentClassName, cell, cell->structure(), ourClassName);
        CRASH();
    }

    // Make sure we can walk the ClassInfo chain
    const ClassInfo* info = cell->classInfo();
    do { } while ((info = info->parentClass));
}
#endif

SlotVisitor::SlotVisitor(Collector& collector, ASCIICString codeName)
    : Base(collector, WTF::move(codeName), collector.m_opaqueRoots)
    , m_markingVersion(MarkedSpace::initialVersion)
#if ASSERT_ENABLED
    , m_isCheckingForDefaultMarkViolation(false)
#endif
{
}

SlotVisitor::~SlotVisitor()
{
    clearMarkStacks();
}

void SlotVisitor::didStartMarking(CollectionScope scope, HeapVersion markingVersion, bool isAnalyzingHeap, bool validatesCellVisits)
{
    // The previous collection's End reset this visitor.
    ASSERT(!m_bytesMarkedHeap);
    ASSERT(!m_bytesMarkedInHeap);
    ASSERT(!m_flushedBytesMarked);
    ASSERT(!m_extraMemoryHeap);
    ASSERT(!m_extraMemoryInHeap.hasOverflowed() && !m_extraMemoryInHeap);
    ASSERT(!m_currentCell);
    ASSERT(!m_validatesCellVisits);
    Base::didStartMarking(scope, isAnalyzingHeap);
    m_markingVersion = markingVersion;
    m_validatesCellVisits = validatesCellVisits;
}

void SlotVisitor::reset()
{
    Base::reset();
    // These counts should have been flushed to each heap by now.
    RELEASE_ASSERT(!m_bytesMarkedInHeap);
    RELEASE_ASSERT(!m_extraMemoryInHeap.hasOverflowed() && !m_extraMemoryInHeap);
    m_bytesMarkedHeap = nullptr;
    m_flushedBytesMarked = 0;
    m_extraMemoryHeap = nullptr;
    m_validatesCellVisits = false;
    RELEASE_ASSERT(!m_currentCell);
}

void SlotVisitor::clearMarkStacks()
{
    forEachMarkStack(
        [&] (MarkStackArray& stack) -> IterationStatus {
            stack.clear();
            return IterationStatus::Continue;
        });
}

void SlotVisitor::append(const ConservativeRoots& conservativeRoots)
{
    HeapCell** roots = conservativeRoots.roots();
    size_t size = conservativeRoots.size();
    for (size_t i = 0; i < size; ++i)
        appendJSCellOrAuxiliary(roots[i]);
}

void SlotVisitor::appendJSCellOrAuxiliary(HeapCell* heapCell)
{
    if (!heapCell)
        return;
    
    ASSERT(!m_isCheckingForDefaultMarkViolation);
    ASSERT(m_collector.hasHeap(*heapCell->heap()));
    
    auto validateCell = [&] (JSCell* jsCell) {
        StructureID structureID = jsCell->structureID();
        
        auto die = [&] (const char* text) {
            WTF::dataFile().atomically(
                [&] (PrintStream& out) {
                    out.print(text);
                    out.print("GC type: ", jsCell->heap()->collectionScope(), "\n");
                    out.print("Object at: ", RawPointer(jsCell), "\n");
                    out.print("Structure ID: ", structureID.bits(), " (", RawPointer(structureID.decode()), ")\n");
                    out.print("Object contents:");
                    for (unsigned i = 0; i < 2; ++i)
                        out.print(" ", format("0x%016llx", std::bit_cast<uint64_t*>(jsCell)[i]));
                    out.print("\n");
                    CellContainer container = jsCell->cellContainer();
                    out.print("Is marked: ", container.isMarked(jsCell), "\n");
                    out.print("Is newly allocated: ", container.isNewlyAllocated(jsCell), "\n");
                    if (container.isMarkedBlock()) {
                        MarkedBlock& block = container.markedBlock();
                        out.print("Block: ", RawPointer(&block), "\n");
                        block.handle().dumpState(out);
                        out.print("\n");
                        out.print("Is marked raw: ", block.isMarkedRaw(jsCell), "\n");
                        out.print("Marking version: ", block.markingVersion(), "\n");
                        out.print("Heap marking version: ", jsCell->heap()->objectSpace().markingVersion(), "\n");
                        out.print("Is newly allocated raw: ", block.isNewlyAllocated(jsCell), "\n");
                        out.print("Newly allocated version: ", block.newlyAllocatedVersion(), "\n");
                        out.print("Heap newly allocated version: ", jsCell->heap()->objectSpace().newlyAllocatedVersion(), "\n");
                    }
                    UNREACHABLE_FOR_PLATFORM();
                });
        };
        
        // It's not OK for the structure to be null at any GC scan point. We must not GC while
        // an object is not fully initialized.
        if (!structureID)
            die("GC scan found corrupt object: structureID is zero!\n");
        
        // It's not OK for the structure to be nuked at any GC scan point.
        if (structureID.isNuked())
            die("GC scan found object in bad state: structureID is nuked!\n");

        // This detects the worst of the badness.
        Integrity::auditStructureID(structureID);
    };

    // In debug mode, we validate before marking since this makes it clearer what the problem
    // was. It's also slower, so we don't do it normally.
    if (ASSERT_ENABLED && isJSCellKind(heapCell->cellKind()))
        validateCell(static_cast<JSCell*>(heapCell));
    
    if (Heap::testAndSetMarked(m_markingVersion, heapCell))
        return;
    
    switch (heapCell->cellKind()) {
    case HeapCell::JSCell:
    case HeapCell::JSCellWithIndexingHeader: {
        // We have ample budget to perform validation here.
    
        JSCell* jsCell = static_cast<JSCell*>(heapCell);
        validateCell(jsCell);
        Integrity::auditCell(jsCell->vm(), jsCell);
        
        jsCell->setCellState(CellState::PossiblyGrey);

        appendToMarkStack(jsCell);
        return;
    }
        
    case HeapCell::Auxiliary: {
        noteLiveAuxiliaryCell(heapCell);
        return;
    } }
}

void SlotVisitor::appendSlow(JSCell* cell, Dependency dependency)
{
    if (m_isAnalyzingHeap) [[unlikely]] {
        // FIXME: A cross-heap edge appears in neither VM's snapshot: it goes to the target cell's VM's snapshot,
        // which has no node for the source and drops it.
        if (HeapAnalyzer* analyzer = cell->vm().activeHeapAnalyzer())
            analyzer->analyzeEdge(m_currentCell, cell, rootMarkReason());
    }

    appendHiddenSlowImpl(cell, dependency);
}

void SlotVisitor::appendHiddenSlow(JSCell* cell, Dependency dependency)
{
    appendHiddenSlowImpl(cell, dependency);
}

ALWAYS_INLINE void SlotVisitor::appendHiddenSlowImpl(JSCell* cell, Dependency dependency)
{
    ASSERT(!m_isCheckingForDefaultMarkViolation);

#if ENABLE(GC_VALIDATION)
    validate(cell);
#endif
    
    if (cell->isPreciseAllocation())
        setMarkedAndAppendToMarkStack(cell->preciseAllocation(), cell, dependency);
    else
        setMarkedAndAppendToMarkStack(cell->markedBlock(), cell, dependency);
}

template<typename ContainerType>
ALWAYS_INLINE void SlotVisitor::setMarkedAndAppendToMarkStack(ContainerType& container, JSCell* cell, Dependency dependency)
{
    if (container.testAndSetMarked(cell, dependency))
        return;
    
    ASSERT(cell->structure());
    
    // Indicate that the object is grey and that:
    // In case of concurrent GC: it's the first time it is grey in this GC cycle.
    // In case of eden collection: it's a new object that became grey rather than an old remembered object.
    cell->setCellState(CellState::PossiblyGrey);
    
    appendToMarkStack(container, cell);
}

void SlotVisitor::appendToMarkStack(JSCell* cell)
{
    if (cell->isPreciseAllocation())
        appendToMarkStack(cell->preciseAllocation(), cell);
    else
        appendToMarkStack(cell->markedBlock(), cell);
}

template<typename ContainerType>
ALWAYS_INLINE void SlotVisitor::appendToMarkStack(ContainerType& container, JSCell* cell)
{
    ASSERT(isMarked(cell));
#if CPU(X86_64)
    if (Options::dumpZappedCellCrashData()) [[unlikely]] {
        if (cell->isZapped()) [[unlikely]]
            reportZappedCellAndCrash(cell);
    }
#endif
    ASSERT(!cell->isZapped());

    container.noteMarked();
    
    m_visitCount++;
    noteBytesMarked(container.vm().heap, container.cellSize());

    m_collectorStack.append(cell);
}

void SlotVisitor::markAuxiliary(const void* base)
{
    HeapCell* cell = std::bit_cast<HeapCell*>(base);
    
    ASSERT(m_collector.hasHeap(*cell->heap()));
    
    if (Heap::testAndSetMarked(m_markingVersion, cell))
        return;
    
    noteLiveAuxiliaryCell(cell);
}

void SlotVisitor::noteLiveAuxiliaryCell(HeapCell* cell)
{
    // We get here once per GC under these circumstances:
    //
    // Eden collection: if the cell was allocated since the last collection and is live somehow.
    //
    // Full collection: if the cell is live somehow.
    
    CellContainer container = cell->cellContainer();
    
    container.assertValidCell(cell->vm(), cell);
    container.noteMarked();
    
    m_visitCount++;

    size_t cellSize = container.cellSize();
    noteBytesMarked(container.vm().heap, cellSize);
    m_nonCellVisitCount += cellSize;
}

NEVER_INLINE void SlotVisitor::flushBytesMarked()
{
    if (!m_bytesMarkedInHeap)
        return;
    m_bytesMarkedHeap->reportBytesMarked(m_bytesMarkedInHeap);
    m_flushedBytesMarked += m_bytesMarkedInHeap;
    m_bytesMarkedInHeap = 0;
}

class SetCurrentCellScope {
public:
    SetCurrentCellScope(SlotVisitor& visitor, const JSCell* cell)
        : m_visitor(visitor)
    {
        ASSERT(!m_visitor.m_currentCell);
        m_visitor.m_currentCell = const_cast<JSCell*>(cell);
    }

    ~SetCurrentCellScope()
    {
        ASSERT(m_visitor.m_currentCell);
        m_visitor.m_currentCell = nullptr;
    }

private:
    SlotVisitor& m_visitor;
};

ALWAYS_INLINE void SlotVisitor::visitChildren(const JSCell* cell)
{
    ASSERT(isMarked(cell));
    
    SetCurrentCellScope currentCellScope(*this, cell);
    
    if (false) {
        dataLog("Visiting ", RawPointer(cell));
        if (!m_isFirstVisit)
            dataLog(" (subsequent)");
        dataLog("\n");
    }
    
    // Funny story: it's possible for the object to be black already, if we barrier the object at
    // about the same time that it's marked. That's fine. It's a gnarly and super-rare race. It's
    // not clear to me that it would be correct or profitable to bail here if the object is already
    // black.
    
    cell->setCellState(CellState::PossiblyBlack);
    
    WTF::storeLoadFence();
    
    switch (cell->type()) {
    case StringType:
        JSString::visitChildren(const_cast<JSCell*>(cell), *this);
        break;
        
    case FinalObjectType:
        JSFinalObject::visitChildren(const_cast<JSCell*>(cell), *this);
        break;

    case ArrayType:
        JSArray::visitChildren(const_cast<JSCell*>(cell), *this);
        break;
        
    default:
        // FIXME: This could be so much better.
        // https://bugs.webkit.org/show_bug.cgi?id=162462
#if CPU(X86_64)
        if (Options::dumpZappedCellCrashData()) [[unlikely]] {
            Structure* structure = cell->structure();
            if (structure) [[likely]] {
                const MethodTable* methodTable = &structure->classInfoForCells()->methodTable;
                methodTable->visitChildren(const_cast<JSCell*>(cell), *this);
                break;
            }
            reportZappedCellAndCrash(const_cast<JSCell*>(cell));
        }
#endif
        cell->methodTable()->visitChildren(const_cast<JSCell*>(cell), *this);
        break;
    }

    if (m_isAnalyzingHeap) [[unlikely]] {
        if (m_isFirstVisit) {
            if (HeapAnalyzer* analyzer = cell->vm().activeHeapAnalyzer())
                analyzer->analyzeNode(const_cast<JSCell*>(cell));
        }
    }
}

template<bool mutatorsAreStopped>
ALWAYS_INLINE void SlotVisitor::visitChildren(FastMarkAppender& appender, const JSCell* cell)
{
    // Funny story: it's possible for the object to be black already, if we barrier the object at
    // about the same time that it's marked. That's fine. It's a gnarly and super-rare race. It's
    // not clear to me that it would be correct or profitable to bail here if the object is already
    // black.

    cell->setCellState(CellState::PossiblyBlack);

    if constexpr (!mutatorsAreStopped)
        WTF::storeLoadFence();

    Structure* structure = cell->structureID().decontaminate().decode();
    CellVisitKind kind = appender.visitsInline() ? structure->cellVisitKind() : CellVisitKind::MethodTable;
    if (tryVisitInline<CellVisitPlacement::InLoop>(appender, const_cast<JSCell*>(cell), structure, kind))
        return;

    appender.cursor().store();
    visitChildrenOutOfLoop(cell, kind);
    appender.cursor().load();
}

// Takes no appender: one whose address escapes loses its cursor and counts from registers.
NEVER_INLINE void SlotVisitor::visitChildrenOutOfLoop(const JSCell* cell, CellVisitKind kind)
{
    if (kind != CellVisitKind::MethodTable) {
        bool isHandled;
        {
            FastMarkAppender appender(*this);
            isHandled = tryVisitInline<CellVisitPlacement::OutOfLoop>(appender, const_cast<JSCell*>(cell), cell->structureID().decontaminate().decode(), kind);
        }
        if (isHandled)
            return;
    }
    // Any appender has stored the top of the stack by now, so the method table may push.
    visitChildrenThroughMethodTable(cell);
}

void SlotVisitor::visitChildrenThroughMethodTable(const JSCell* cell)
{
    ASSERT(isMarked(cell));

    SetCurrentCellScope currentCellScope(*this, cell);

    if (false) {
        dataLog("Visiting ", RawPointer(cell));
        if (!m_isFirstVisit)
            dataLog(" (subsequent)");
        dataLog("\n");
    }

#if CPU(X86_64)
    if (Options::dumpZappedCellCrashData()) [[unlikely]] {
        if (!cell->structure()) [[unlikely]]
            reportZappedCellAndCrash(const_cast<JSCell*>(cell));
    }
#endif
    cell->methodTable()->visitChildren(const_cast<JSCell*>(cell), *this);

    if (m_isAnalyzingHeap) [[unlikely]] {
        if (m_isFirstVisit) {
            if (HeapAnalyzer* analyzer = cell->vm().activeHeapAnalyzer())
                analyzer->analyzeNode(const_cast<JSCell*>(cell));
        }
    }
}

void SlotVisitor::visitAsConstraint(const JSCell* cell)
{
    m_isFirstVisit = false;
    if (Options::runsCompiledImage()) {
        FastMarkAppender appender(*this);
        visitChildren<false>(appender, cell);
        return;
    }
    visitChildren(cell);
}

inline void SlotVisitor::propagateExternalMemoryVisitedIfNecessary()
{
    if (m_isFirstVisit)
        flushExtraMemoryVisited();
}

void SlotVisitor::flushExtraMemoryVisited()
{
    if (m_extraMemoryInHeap.hasOverflowed())
        m_extraMemoryHeap->reportExtraMemoryVisited(std::numeric_limits<size_t>::max());
    else if (m_extraMemoryInHeap)
        m_extraMemoryHeap->reportExtraMemoryVisited(m_extraMemoryInHeap);
    m_extraMemoryInHeap = 0;
}

void SlotVisitor::donateKnownParallel(MarkStackArray& from, MarkStackArray& to)
{
    // NOTE: Because we re-try often, we can afford to be conservative, and
    // assume that donating is not profitable.

    // Avoid locking when a thread reaches a dead end in the object graph.
    if (from.size() < 2)
        return;

    constexpr size_t minCellsPerHelper = 512;
    if (from.size() < minCellsPerHelper && !collector().hasStartedHelpers())
        return;

    // If there's already some shared work queued up, be conservative and assume
    // that donating more is not profitable.
    if (to.size())
        return;

    // If we're contending on the lock, be conservative and assume that another
    // thread is already donating.
    if (!collector().m_markingMutex.tryLock())
        return;
    Locker locker { AdoptLock, collector().m_markingMutex };

    // Otherwise, assume that a thread will go idle soon, and donate.
    from.donateSomeCellsTo(to);

    collector().recallHelpers(locker);
    if (Collector::startsHelpersLazily()) {
        collector().startHelpers();
        collector().m_markingConditionVariable.notifyOne();
        return;
    }
    collector().m_markingConditionVariable.notifyAll();
}

void SlotVisitor::donateKnownParallel()
{
    forEachMarkStack(
        [&] (MarkStackArray& stack) -> IterationStatus {
            donateKnownParallel(stack, correspondingGlobalStack(stack));
            return IterationStatus::Continue;
        });
}

namespace {

struct UnlimitedDrainBudget {
    static constexpr bool supportsStoppedMutators = true;

    ALWAYS_INLINE bool isExhausted(const FastMarkAppender&) const { return false; }
    ALWAYS_INLINE void didPop(const JSCell*) { }
};

struct ByteDrainBudget {
    // An increment of draining runs on a mutator's own visitor.
    static constexpr bool supportsStoppedMutators = false;

    ALWAYS_INLINE bool isExhausted(const FastMarkAppender& appender) const { return cellBytesVisited + appender.nonCellVisitCount() >= bytesRequested; }
    ALWAYS_INLINE void didPop(const JSCell* cell) { cellBytesVisited += cell->cellSize(); }

    size_t bytesRequested;
    size_t cellBytesVisited { 0 };
};

} // anonymous namespace

template<bool drainsCollectorStack, bool mutatorsAreStopped, typename Budget>
NEVER_INLINE void SlotVisitor::drainStackWithAppender(MarkStackArray& stack, unsigned countdown, Budget& budget)
{
    FastMarkAppender appender(*this);
    auto& cursor = appender.cursor();

#if CPU(X86_64)
    for (; countdown && !budget.isExhausted(appender); --countdown) {
        const JSCell* cell;
        if constexpr (drainsCollectorStack) {
            if (cursor.next == cursor.first)
                break;
            cell = *--cursor.next;
        } else {
            if (!stack.canRemoveLast())
                break;
            cell = stack.removeLast();
        }
        budget.didPop(cell);
        visitChildren<mutatorsAreStopped>(appender, cell);
    }
#else
    auto popAndPrefetch = [&] ALWAYS_INLINE_LAMBDA -> const JSCell* {
        if (!countdown || budget.isExhausted(appender))
            return nullptr;
        if constexpr (drainsCollectorStack) {
            if (cursor.next == cursor.first)
                return nullptr;
            --countdown;
            const JSCell* cell = *--cursor.next;
            __builtin_prefetch(cell);
            return cell;
        } else {
            if (!stack.canRemoveLast())
                return nullptr;
            --countdown;
            return stack.popAndPrefetch();
        }
    };

    for (const JSCell* next = popAndPrefetch(); next;) {
        const JSCell* cell = next;
        next = popAndPrefetch();
        budget.didPop(cell);
        visitChildren<mutatorsAreStopped>(appender, cell);
    }
#endif
}

template<typename Budget>
ALWAYS_INLINE void SlotVisitor::drainStack(MarkStackArray& stack, unsigned countdown, Budget& budget)
{
    ASSERT(Budget::supportsStoppedMutators || !m_mutatorsAreStopped);

    auto drainSome = [&](unsigned count) {
        if (!m_isFirstVisit) {
            drainStackWithAppender<false, false>(stack, count, budget);
            return;
        }
        if constexpr (Budget::supportsStoppedMutators) {
            if (m_mutatorsAreStopped) {
                drainStackWithAppender<true, true>(stack, count, budget);
                return;
            }
        }
        drainStackWithAppender<true, false>(stack, count, budget);
    };

    if (!m_validatesCellVisits) [[likely]] {
        drainSome(countdown);
        return;
    }

    for (; countdown && stack.canRemoveLast(); --countdown) {
        const JSCell* cell = stack.removeLast();
        stack.append(cell);
        CellVisitValidator::validate(*this, cell);
        drainSome(1);
    }
}

NEVER_INLINE void SlotVisitor::drain(MonotonicTime timeout)
{
    if (!m_isInParallelMode) {
        dataLog("FATAL: attempting to drain when not in parallel mode.\n");
        RELEASE_ASSERT_NOT_REACHED();
    }

    while (!hasElapsed(timeout)) {
        IterationStatus status = forEachMarkStack(
            [&] (MarkStackArray& stack) -> IterationStatus {
                if (stack.isEmpty())
                    return IterationStatus::Continue;

                stack.refill();

                m_isFirstVisit = (&stack == &m_collectorStack);

                // The highest cost of GC marking is a cache miss when reading a cell, coming from the GC marker stack,
                // because each cell would be likely placed in a random place. We perform software prefetching onto
                // one next cell while accessing the current cell to make memory fetching in flight while handling
                // the current cell.
                unsigned countdown = Options::minimumNumberOfScansBetweenRebalance();
                if (Options::runsCompiledImage()) {
                    UnlimitedDrainBudget budget;
                    drainStack(stack, countdown, budget);
                    return IterationStatus::Done;
                }
                auto popAndPrefetch = [&] ALWAYS_INLINE_LAMBDA -> const JSCell* {
                    if (!countdown || !stack.canRemoveLast())
                        return nullptr;
                    --countdown;
                    return stack.popAndPrefetch();
                };
                for (const JSCell* next = popAndPrefetch(); next;) {
                    const JSCell* cell = next;
                    next = popAndPrefetch();
                    visitChildren(cell);
                }
                return IterationStatus::Done;
            });
        propagateExternalMemoryVisitedIfNecessary();
        if (status == IterationStatus::Continue)
            break;

        donateKnownParallel();
    }
}

size_t SlotVisitor::performIncrementOfDraining(size_t bytesRequested)
{
    RELEASE_ASSERT(m_isInParallelMode);

    size_t cellsRequested = bytesRequested / MarkedBlock::atomSize;
    {
        Locker locker { collector().m_markingMutex };
        forEachMarkStack(
            [&] (MarkStackArray& stack) -> IterationStatus {
                cellsRequested -= correspondingGlobalStack(stack).transferTo(stack, cellsRequested);
                return cellsRequested ? IterationStatus::Continue : IterationStatus::Done;
            });
    }

    size_t cellBytesVisited = 0;
    m_nonCellVisitCount = 0;

    auto bytesVisited = [&] () -> size_t {
        return cellBytesVisited + m_nonCellVisitCount;
    };

    auto isDone = [&] () -> bool {
        return bytesVisited() >= bytesRequested;
    };
    
    while (!isDone()) {
        IterationStatus status = forEachMarkStack(
            [&](MarkStackArray& stack) -> IterationStatus {
                if (stack.isEmpty() || isDone())
                    return IterationStatus::Continue;

                stack.refill();

                m_isFirstVisit = (&stack == &m_collectorStack);

                unsigned countdown = Options::minimumNumberOfScansBetweenRebalance();
                if (Options::runsCompiledImage()) {
                    ByteDrainBudget budget { bytesRequested, cellBytesVisited };
                    drainStack(stack, countdown, budget);
                    cellBytesVisited = budget.cellBytesVisited;
                    return IterationStatus::Done;
                }
                auto popAndPrefetch = [&] ALWAYS_INLINE_LAMBDA -> const JSCell* {
                    if (!countdown || !stack.canRemoveLast() || isDone())
                        return nullptr;
                    --countdown;
                    return stack.popAndPrefetch();
                };
                for (const JSCell* next = popAndPrefetch(); next;) {
                    const JSCell* cell = next;
                    next = popAndPrefetch();
                    cellBytesVisited += cell->cellSize();
                    visitChildren(cell);
                }
                return IterationStatus::Done;
            });
        propagateExternalMemoryVisitedIfNecessary();
        if (status == IterationStatus::Continue)
            break;
        donateKnownParallel();
    }

    donateAll();

    return bytesVisited();
}

bool SlotVisitor::didReachTermination()
{
    Locker locker { collector().m_markingMutex };
    return didReachTermination(locker);
}

bool SlotVisitor::didReachTermination(const AbstractLocker& locker)
{
#if ASSERT_ENABLED
    // Every site that shares cells or sets a bonus task asks for the helpers that left (Collector::recallHelpers).
    assertIsHeld(collector().m_markingMutex);
    ASSERT(!collector().m_helpersHaveLeft
        || (collector().m_sharedCollectorMarkStack->isEmpty() && collector().m_sharedMutatorMarkStack->isEmpty() && !collector().m_bonusVisitorTask));
#endif
    return !collector().m_numberOfActiveParallelMarkers
        && !hasWork(locker);
}

bool SlotVisitor::hasWork(const AbstractLocker&)
{
    return !isEmpty()
        || !collector().m_sharedCollectorMarkStack->isEmpty()
        || !collector().m_sharedMutatorMarkStack->isEmpty()
        || !collector().m_deferredRootRegions.isEmpty();
}

bool SlotVisitor::defersRootRegions() const
{
    return Options::runsCompiledImage() && !m_isAnalyzingHeap;
}

void SlotVisitor::deferRootRegion(const DeferredRootRegion& region)
{
    ASSERT(defersRootRegions());
    ++m_visitCount;
    Locker locker { collector().m_markingMutex };
    collector().m_deferredRootRegions.append(region);
}

NEVER_INLINE SlotVisitor::SharedDrainResult SlotVisitor::drainFromShared(SharedDrainMode sharedDrainMode, MonotonicTime timeout)
{
    ASSERT(m_isInParallelMode);
    
    ASSERT(Options::numberOfGCMarkers());

    bool isActive = false;
    while (true) {
        RefPtr<SharedTask<void(SlotVisitor&)>> bonusTask;
        std::optional<DeferredRootRegion> rootRegion;
        
        {
            Locker locker { collector().m_markingMutex };
            if (isActive)
                collector().m_numberOfActiveParallelMarkers--;
            collector().m_numberOfWaitingParallelMarkers++;
            auto stopWaiting = makeScopeExit([&] {
                locker.assertIsHolding(collector().m_markingMutex);
                collector().m_numberOfWaitingParallelMarkers--;
            });

            if (sharedDrainMode == MainDrain) {
                while (true) {
                    if (hasElapsed(timeout))
                        return SharedDrainResult::TimedOut;

                    if (didReachTermination(locker)) {
                        // No marker needs waking here. There is no work which can be processed in the helpers.
                        return SharedDrainResult::Done;
                    }
                    
                    if (hasWork(locker))
                        break;

                    collector().m_markingConditionVariable.waitUntil(collector().m_markingMutex, timeout);
                }
            } else {
                ASSERT(sharedDrainMode == HelperDrain);

                if (hasElapsed(timeout))
                    return SharedDrainResult::TimedOut;
                
                if (didReachTermination(locker)) {
                    // This is necessary to wake up MainDrain side.
                    collector().m_markingConditionVariable.notifyAll();
                    
                    // If we're in concurrent mode, then we know that the mutator will eventually do
                    // the right thing because:
                    // - It's possible that the collector has the conn. In that case, the collector will
                    //   wake up from the notification above. This will happen if the app released heap
                    //   access. Native apps can spend a lot of time with heap access released.
                    // - It's possible that the mutator will allocate soon. Then it will check if we
                    //   reached termination. This is the most likely outcome in programs that allocate
                    //   a lot.
                    // - WebCore never releases access. But WebCore has a runloop. The runloop will check
                    //   if we reached termination.
                    // So, this tells the runloop that it's got things to do.
                    protect(m_collector.heap().m_stopIfNecessaryTimer)->scheduleSoon();
                }

                auto isReady = [&] () -> bool {
                    locker.assertIsHolding(collector().m_markingMutex);
                    return hasWork(locker)
                        || collector().m_bonusVisitorTask
                        || collector().m_parallelMarkersShouldExit;
                };

                // Bun: a helper with nothing to do waits for the conductor, which gives it work or ends the collection. It does
                // not wait for longer than gcHelpersLeaveDelayMS while the collection goes on only when a mutator polls: that
                // mutator can sleep for any time, and this thread is one of the pool that every heap and every compiler of
                // the process shares. The helper gives the thread back, and Collector::recallHelpers() asks for it when there
                // is work again. Only with no marker active: an active one shares cells again and again, and each time would
                // have to ask.
                // Upstream keeps the thread (WebKit/WebKit@a3610f18d878): "GC marking helpers hold their pool thread until the
                // collection ends, including while parked waiting for marking work, as they held their dedicated thread
                // before. (Lending a parked helper's capacity to other work was tried and measured neutral to negative: the
                // timed park it needed made collections slower when many VMs collect at once. Instead, JIT always gets at
                // least 4 threads, so compiles are not starved during a collection.)" Here no capacity is lent: the task
                // returns. The one wait with a time limit is that of a helper whose collection can go on at a poll of its
                // mutator only, and the limit is for the mutator whose thread the system has taken a processor from: a helper
                // that left at once was not back for the next stop of such a mutator, where more heaps collect than the pool
                // has threads for.
                auto canLeave = [&] () -> bool {
                    locker.assertIsHolding(collector().m_markingMutex);
                    return Options::gcHelpersLeaveWhenConductorIsAway()
                        && !Collector::startsHelpersLazily()
                        && !collector().m_numberOfActiveParallelMarkers
                        && collector().waitsForMutatorToPoll();
                };

                for (;;) {
                    bool isReadyOrCanLeave = collector().m_markingConditionVariable.waitUntil(collector().m_markingMutex, timeout, [&] {
                        return isReady() || canLeave();
                    });
                    if (!isReadyOrCanLeave || isReady())
                        break;

                    if (collector().m_markingConditionVariable.waitFor(collector().m_markingMutex, Seconds::fromMilliseconds(Options::gcHelpersLeaveDelayMS()), isReady))
                        break;
                    // The phase and the conn change with no lock held, so the answer can be another one now: a conductor came,
                    // and has given no work yet.
                    if (canLeave()) {
                        collector().helperWillLeave(locker);
                        return SharedDrainResult::Left;
                    }
                }

                if (collector().m_parallelMarkersShouldExit)
                    return SharedDrainResult::Done;

                if (!hasWork(locker) && collector().m_bonusVisitorTask)
                    bonusTask = collector().m_bonusVisitorTask;
            }
            
            if (!bonusTask && isEmpty()) {
                forEachMarkStack(
                    [&] (MarkStackArray& stack) -> IterationStatus {
                        locker.assertIsHolding(collector().m_markingMutex);
                        stack.stealSomeCellsFrom(
                            correspondingGlobalStack(stack),
                            collector().m_numberOfWaitingParallelMarkers);
                        return IterationStatus::Continue;
                    });
                if (isEmpty() && !collector().m_deferredRootRegions.isEmpty())
                    rootRegion = collector().m_deferredRootRegions.takeLast();
                if (Collector::startsHelpersLazily() && hasWork(locker))
                    collector().m_markingConditionVariable.notifyOne();
            }

            collector().m_numberOfActiveParallelMarkers++;
        }

        if (bonusTask) {
            bonusTask->run(*this);

            // The main thread could still be running, and may run for a while. Unless we clear the task
            // ourselves, we will keep looping around trying to run the task.
            {
                Locker locker { collector().m_markingMutex };
                if (collector().m_bonusVisitorTask == bonusTask)
                    collector().m_bonusVisitorTask = nullptr;
                bonusTask = nullptr;
                collector().m_bonusVisitorTaskConditionVariable.notifyOne();
            }
        } else {
            if (rootRegion)
                rootRegion->visit(*this, rootRegion->owner, rootRegion->beginOffset, rootRegion->endOffset);
            else
                RELEASE_ASSERT(!isEmpty());
            drain(timeout);
        }
        
        isActive = true;
    }
}

SlotVisitor::SharedDrainResult SlotVisitor::drainInParallel(MonotonicTime timeout)
{
    donateAndDrain(timeout);
    return drainFromShared(MainDrain, timeout);
}

SlotVisitor::SharedDrainResult SlotVisitor::drainInParallelPassively(MonotonicTime timeout)
{
    ASSERT(m_isInParallelMode);
    // This thread counts as one of the markers but does not mark here, so there must be at least one other.
    ASSERT(Options::numberOfGCMarkers() > 1);

    Locker locker { collector().m_markingMutex };
    donateAll(locker);

    // Wait for termination.
    for (;;) {
        if (hasElapsed(timeout))
            return SharedDrainResult::TimedOut;

        if (didReachTermination(locker)) {
            // No marker needs waking here. There is no work which can be processed in the helpers.
            return SharedDrainResult::Done;
        }

        collector().m_markingConditionVariable.waitUntil(collector().m_markingMutex, timeout);
    }
}

void SlotVisitor::donateAll()
{
    if (isEmpty())
        return;
    
    donateAll(Locker { collector().m_markingMutex });
}

void SlotVisitor::donateAll(const AbstractLocker& locker)
{
    assertIsHeld(collector().m_markingMutex);
    forEachMarkStack(
        [&] (MarkStackArray& stack) -> IterationStatus {
            stack.transferTo(correspondingGlobalStack(stack));
            return IterationStatus::Continue;
        });

    if (!collector().m_sharedCollectorMarkStack->isEmpty() || !collector().m_sharedMutatorMarkStack->isEmpty()) {
        if (!collector().hasStartedHelpers())
            collector().startHelpers();
        collector().recallHelpers(locker);
    }
    collector().m_markingConditionVariable.notifyAll();
}

void SlotVisitor::donate()
{
    if (!m_isInParallelMode) {
        dataLog("FATAL: Attempting to donate when not in parallel mode.\n");
        RELEASE_ASSERT_NOT_REACHED();
    }
    
    if (Options::numberOfGCMarkers() == 1)
        return;
    
    donateKnownParallel();
}

void SlotVisitor::donateAndDrain(MonotonicTime timeout)
{
    donate();
    drain(timeout);
}

void SlotVisitor::didRace(const VisitRaceKey& race)
{
    dataLogLnIf(Options::verboseVisitRace(), toUTF8CString("GC visit race: ", race));
    
    Locker locker { collector().m_raceMarkStackLock };
    JSCell* cell = race.cell();
    cell->setCellState(CellState::PossiblyGrey);
    collector().m_raceMarkStack->append(cell);
}

void SlotVisitor::dump(PrintStream& out) const
{
    out.print("Collector: [", pointerListDump(collectorMarkStack()), "], Mutator: [", pointerListDump(mutatorMarkStack()), "]");
}

MarkStackArray& SlotVisitor::correspondingGlobalStack(MarkStackArray& stack)
{
    if (&stack == &m_collectorStack)
        return *collector().m_sharedCollectorMarkStack;
    RELEASE_ASSERT(&stack == &m_mutatorStack);
    return *collector().m_sharedMutatorMarkStack;
}

NO_RETURN_DUE_TO_CRASH void SlotVisitor::addParallelConstraintTask(RefPtr<SharedTask<void(AbstractSlotVisitor&)>>)
{
    RELEASE_ASSERT_NOT_REACHED();
}

void SlotVisitor::addParallelConstraintTask(RefPtr<SharedTask<void(SlotVisitor&)>> task)
{
    RELEASE_ASSERT(m_currentSolver);
    RELEASE_ASSERT(m_currentConstraint);
    RELEASE_ASSERT(task);

    m_currentSolver->addParallelTask(task, *m_currentConstraint);
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
