/*
 *  Copyright (C) 1999-2000 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2026 Apple Inc. All rights reserved.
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

#include "ArrayBuffer.h"
#include "CellState.h"
#include "CollectionScope.h"
#include "CollectorPhase.h"
#include "CompleteSubspace.h"
#include "DeleteAllCodeEffort.h"
#include "GCCompletionCallback.h"
#include "GCConductor.h"
#include "GCIncomingRefCountedSet.h"
#include "GCMemoryOperations.h"
#include "GCRequest.h"
#include "HeapObserver.h"
#include "IsoCellSet.h"
#include "IsoHeapCellType.h"
#include "IsoInlinedHeapCellType.h"
#include "IsoSubspace.h"
#include "JSDestructibleObjectHeapCellType.h"
#include "MarkedBlock.h"
#include "MarkedSpace.h"
#include "MutatorState.h"
#include "PreciseSubspace.h"
#include "StrongSet.h"
#include "StructureID.h"
#include "Synchronousness.h"
#include "WeakHandleOwner.h"
#include <JavaScriptCore/AOTHeapCellClasses.h>
#include <JavaScriptCore/SubspaceAccess.h>
#include <wtf/ApproximateTime.h>
#include <wtf/AutomaticThread.h>
#include <wtf/Box.h>
#include <wtf/ConcurrentPtrHashSet.h>
#include <wtf/Deque.h>
#include <wtf/DoublyLinkedList.h>
#include <wtf/HashCountedSet.h>
#include <wtf/HashSet.h>
#include <wtf/Lock.h>
#include <wtf/Markable.h>
#include <wtf/NotFound.h>
#include <wtf/SegmentedVector.h>
#include <wtf/SentinelLinkedList.h>
#include <wtf/Threading.h>

#if USE(BUN_JSC_ADDITIONS)
#include "WeakSet.h"
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class CagedAlignedMemoryAllocator;
class CodeBlock;
class CodeBlockSet;
class CollectingScope;
class Collector;
class ConservativeRoots;
class GCDeferralContext;
class EdenGCActivityCallback;
class FastMallocAlignedMemoryAllocator;
class FullGCActivityCallback;
class FunctionExecutable;
class GCActivityCallback;
class GCAwareJITStubRoutine;
class GigacageAlignedMemoryAllocator;
class Heap;
class HeapProfiler;
class HeapVerifier;
class IncrementalSweeper;
class JITStubRoutine;
class JITStubRoutineSet;
class JSCell;
class JSRopeString;
class JSString;
class JSValue;
class MachineThreads;
class MarkStackArray;
class MarkStackMergingConstraint;
class MarkedBlockCage;
class BlockDirectory;
class MarkedVectorBase;
class MarkingConstraint;
class MutatorScheduler;
class RunningScope;
class SlotVisitor;
class SpaceTimeMutatorScheduler;
class StopIfNecessaryTimer;
class StoredCellLog;
class StructureAlignedMemoryAllocator;
class SweepingScope;
class SymbolTable;
class VM;
class WeakGCHashTable;
struct CurrentThreadState;

#ifdef JSC_GLIB_API_ENABLED
class JSCGLibWrapperObject;
#endif

namespace DFG {
class SpeculativeJIT;
}

namespace Wasm {
class Callee;
}

namespace GCClient {
class Heap;
}

#define FOR_EACH_JSC_COMMON_ISO_SUBSPACE(v) \
    v(arraySpace, cellHeapCellType, JSArray) \
    v(calleeSpace, cellHeapCellType, JSCallee) \
    v(clonedArgumentsSpace, cellHeapCellType, ClonedArguments) \
    v(customGetterSetterSpace, cellHeapCellType, CustomGetterSetter) \
    v(dateInstanceSpace, cellHeapCellType, DateInstance) \
    v(domAttributeGetterSetterSpace, cellHeapCellType, DOMAttributeGetterSetter) \
    v(exceptionSpace, destructibleCellHeapCellType, Exception) \
    v(functionSpace, cellHeapCellType, JSFunction) \
    v(getterSetterSpace, cellHeapCellType, GetterSetter) \
    v(globalLexicalEnvironmentSpace, globalLexicalEnvironmentHeapCellType, JSGlobalLexicalEnvironment) \
    v(internalFunctionSpace, cellHeapCellType, InternalFunction) \
    v(jsGlobalProxySpace, cellHeapCellType, JSGlobalProxy) \
    v(nativeExecutableSpace, destructibleCellHeapCellType, NativeExecutable) \
    v(numberObjectSpace, cellHeapCellType, NumberObject) \
    v(plainObjectSpace, cellHeapCellType, JSNonFinalObject) \
    v(promiseSpace, cellHeapCellType, JSPromise) \
    v(iteratorSpace, cellHeapCellType, JSIterator) \
    v(propertyNameEnumeratorSpace, cellHeapCellType, JSPropertyNameEnumerator) \
    v(propertyTableSpace, destructibleCellHeapCellType, PropertyTable) \
    v(regExpSpace, destructibleCellHeapCellType, RegExp) \
    v(regExpObjectSpace, cellHeapCellType, RegExpObject) \
    v(ropeStringSpace, ropeStringHeapCellType, JSRopeString) \
    v(scopedArgumentsSpace, cellHeapCellType, ScopedArguments) \
    v(sparseArrayValueMapSpace, destructibleCellHeapCellType, SparseArrayValueMap) \
    v(stringSpace, stringHeapCellType, JSString) \
    v(stringObjectSpace, cellHeapCellType, StringObject) \
    v(structureChainSpace, cellHeapCellType, StructureChain) \
    v(structureRareDataSpace, destructibleCellHeapCellType, StructureRareData) \
    v(symbolTableSpace, destructibleCellHeapCellType, SymbolTable) \
    v(internalFieldTupleSpace, cellHeapCellType, InternalFieldTuple)

#if ENABLE(WEBASSEMBLY)
#define FOR_EACH_JSC_WEBASSEMBLY_STRUCTURE_ISO_SUBSPACE(v) \
    v(webAssemblyGCStructureSpace, destructibleCellHeapCellType, WebAssemblyGCStructure)
#else
#define FOR_EACH_JSC_WEBASSEMBLY_STRUCTURE_ISO_SUBSPACE(v)
#endif

#define FOR_EACH_JSC_STATIC_STRUCTURE_ISO_SUBSPACE(v) \
    v(structureSpace, destructibleCellHeapCellType, Structure) \
    v(brandedStructureSpace, destructibleCellHeapCellType, BrandedStructure) \
    FOR_EACH_JSC_WEBASSEMBLY_STRUCTURE_ISO_SUBSPACE(v)

#define FOR_EACH_JSC_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_COMMON_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_STATIC_STRUCTURE_ISO_SUBSPACE(v)

#if JSC_OBJC_API_ENABLED
#define FOR_EACH_JSC_OBJC_API_DYNAMIC_ISO_SUBSPACE(v) \
    v(apiWrapperObjectSpace, apiWrapperObjectHeapCellType, JSCallbackObject<JSAPIWrapperObject>) \
    v(objCCallbackFunctionSpace, objCCallbackFunctionHeapCellType, ObjCCallbackFunction)
#else
#define FOR_EACH_JSC_OBJC_API_DYNAMIC_ISO_SUBSPACE(v)
#endif

#ifdef JSC_GLIB_API_ENABLED
#define FOR_EACH_JSC_GLIB_API_DYNAMIC_ISO_SUBSPACE(v) \
    v(apiWrapperObjectSpace, apiWrapperObjectHeapCellType, JSCallbackObject<JSAPIWrapperObject>) \
    v(jscCallbackFunctionSpace, jscCallbackFunctionHeapCellType, JSCCallbackFunction) \
    v(callbackAPIWrapperGlobalObjectSpace, callbackAPIWrapperGlobalObjectHeapCellType, JSCallbackObject<JSAPIWrapperGlobalObject>)
#else
#define FOR_EACH_JSC_GLIB_API_DYNAMIC_ISO_SUBSPACE(v)
#endif

#if ENABLE(WEBASSEMBLY)
#define FOR_EACH_JSC_WEBASSEMBLY_DYNAMIC_ISO_SUBSPACE(v) \
    v(pinballCompletionSpace, destructibleCellHeapCellType, PinballCompletion) \
    v(webAssemblyExceptionSpace, webAssemblyExceptionHeapCellType, JSWebAssemblyException) \
    v(webAssemblyFunctionSpace, webAssemblyFunctionHeapCellType, WebAssemblyFunction) \
    v(webAssemblyGlobalSpace, webAssemblyGlobalHeapCellType, JSWebAssemblyGlobal) \
    v(webAssemblyMemorySpace, webAssemblyMemoryHeapCellType, JSWebAssemblyMemory) \
    v(webAssemblyModuleSpace, webAssemblyModuleHeapCellType, JSWebAssemblyModule) \
    v(webAssemblyModuleRecordSpace, webAssemblyModuleRecordHeapCellType, WebAssemblyModuleRecord) \
    v(webAssemblySuspendingWrapperSpace, cellHeapCellType, JSWebAssemblySuspendingWrapper) \
    v(webAssemblyTableSpace, webAssemblyTableHeapCellType, JSWebAssemblyTable) \
    v(webAssemblyTagSpace, webAssemblyTagHeapCellType, JSWebAssemblyTag) \
    v(webAssemblyStreamingContextSpace, destructibleCellHeapCellType, JSWebAssemblyStreamingContext) \
    v(webAssemblyWrapperFunctionSpace, cellHeapCellType, WebAssemblyWrapperFunction)

// FIXME: This is a bit confusingly named since the objects in here are exclusive to the subspace but they can vary in size thus can't be in an IsoSubspace.
#define FOR_EACH_JSC_WEBASSEMBLY_DYNAMIC_NON_ISO_SUBSPACE(v) \
    v(webAssemblyInstanceSpace, webAssemblyInstanceHeapCellType, JSWebAssemblyInstance, PreciseSubspace)

#else
#define FOR_EACH_JSC_WEBASSEMBLY_DYNAMIC_ISO_SUBSPACE(v)
#define FOR_EACH_JSC_WEBASSEMBLY_DYNAMIC_NON_ISO_SUBSPACE(v)
#endif

#if ENABLE(FFI)
#define FOR_EACH_JSC_FFI_DYNAMIC_ISO_SUBSPACE(v) \
    v(ffiFunctionSpace, ffiFunctionHeapCellType, JSFFIFunction) \
    v(ffiCallbackSpace, ffiCallbackHeapCellType, JSFFICallback)
#else
#define FOR_EACH_JSC_FFI_DYNAMIC_ISO_SUBSPACE(v)
#endif

#if ENABLE(AOT)
#define FOR_EACH_JSC_AOT_DYNAMIC_NON_ISO_SUBSPACE(v) \
    v(aotClosureSpace, cellHeapCellType, AOT::Closure, CompleteSubspace) \
    v(cagedAuxiliarySpace, auxiliaryHeapCellType, HeapCell, CompleteSubspace)
#else
#define FOR_EACH_JSC_AOT_DYNAMIC_NON_ISO_SUBSPACE(v)
#endif

#define FOR_EACH_JSC_DYNAMIC_NON_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_AOT_DYNAMIC_NON_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_WEBASSEMBLY_DYNAMIC_NON_ISO_SUBSPACE(v)

#define FOR_EACH_JSC_DYNAMIC_STRUCTURE_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_AOT_STRUCTURE_ISO_SUBSPACE(v)

#define FOR_EACH_JSC_DYNAMIC_COMMON_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_OBJC_API_DYNAMIC_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_GLIB_API_DYNAMIC_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_FFI_DYNAMIC_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_AOT_DYNAMIC_ISO_SUBSPACE(v) \
    \
    v(apiGlobalObjectSpace, apiGlobalObjectHeapCellType, JSAPIGlobalObject) \
    v(apiValueWrapperSpace, cellHeapCellType, JSAPIValueWrapper) \
    v(arrayBufferSpace, cellHeapCellType, JSArrayBuffer) \
    v(arrayIteratorSpace, cellHeapCellType, JSArrayIterator) \
    v(bigInt64ArraySpace, cellHeapCellType, JSBigInt64Array) \
    v(bigIntObjectSpace, cellHeapCellType, BigIntObject) \
    v(bigUint64ArraySpace, cellHeapCellType, JSBigUint64Array) \
    v(booleanObjectSpace, cellHeapCellType, BooleanObject) \
    v(boundFunctionSpace, cellHeapCellType, JSBoundFunction) \
    v(callbackConstructorSpace, callbackConstructorHeapCellType, JSCallbackConstructor) \
    v(callbackGlobalObjectSpace, callbackGlobalObjectHeapCellType, JSCallbackObject<JSGlobalObject>) \
    v(callbackFunctionSpace, cellHeapCellType, JSCallbackFunction) \
    v(callbackObjectSpace, callbackObjectHeapCellType, JSCallbackObject<JSNonFinalObject>) \
    v(customGetterFunctionSpace, customGetterFunctionHeapCellType, JSCustomGetterFunction) \
    v(customSetterFunctionSpace, customSetterFunctionHeapCellType, JSCustomSetterFunction) \
    v(dataViewSpace, cellHeapCellType, JSDataView) \
    v(debuggerScopeSpace, cellHeapCellType, DebuggerScope) \
    v(errorInstanceSpace, errorInstanceHeapCellType, ErrorInstance) \
    v(finalizationRegistrySpace, finalizationRegistryCellType, JSFinalizationRegistry) \
    v(float16ArraySpace, cellHeapCellType, JSFloat16Array) \
    v(float32ArraySpace, cellHeapCellType, JSFloat32Array) \
    v(float64ArraySpace, cellHeapCellType, JSFloat64Array) \
    v(functionRareDataSpace, destructibleCellHeapCellType, FunctionRareData) \
    v(functionWithFieldsSpace, cellHeapCellType, JSFunctionWithFields) \
    v(globalObjectSpace, globalObjectHeapCellType, JSGlobalObject) \
    v(injectedScriptHostSpace, injectedScriptHostSpaceHeapCellType, Inspector::JSInjectedScriptHost) \
    v(int8ArraySpace, cellHeapCellType, JSInt8Array) \
    v(int16ArraySpace, cellHeapCellType, JSInt16Array) \
    v(int32ArraySpace, cellHeapCellType, JSInt32Array) \
    v(intlCollatorSpace, intlCollatorHeapCellType, IntlCollator) \
    v(intlDateTimeFormatSpace, intlDateTimeFormatHeapCellType, IntlDateTimeFormat) \
    v(intlDisplayNamesSpace, intlDisplayNamesHeapCellType, IntlDisplayNames) \
    v(intlDurationFormatSpace, intlDurationFormatHeapCellType, IntlDurationFormat) \
    v(intlListFormatSpace, intlListFormatHeapCellType, IntlListFormat) \
    v(intlLocaleSpace, intlLocaleHeapCellType, IntlLocale) \
    v(intlNumberFormatSpace, intlNumberFormatHeapCellType, IntlNumberFormat) \
    v(intlPluralRulesSpace, intlPluralRulesHeapCellType, IntlPluralRules) \
    v(intlRelativeTimeFormatSpace, intlRelativeTimeFormatHeapCellType, IntlRelativeTimeFormat) \
    v(intlSegmentIteratorSpace, intlSegmentIteratorHeapCellType, IntlSegmentIterator) \
    v(intlSegmenterSpace, intlSegmenterHeapCellType, IntlSegmenter) \
    v(intlSegmentsSpace, intlSegmentsHeapCellType, IntlSegments) \
    v(iteratorHelperSpace, cellHeapCellType, JSIteratorHelper) \
    v(javaScriptCallFrameSpace, javaScriptCallFrameHeapCellType, Inspector::JSJavaScriptCallFrame) \
    v(jsModuleRecordSpace, jsModuleRecordHeapCellType, JSModuleRecord) \
    v(moduleRegistryEntrySpace, destructibleCellHeapCellType, ModuleRegistryEntry) \
    v(moduleLoadingContextSpace, destructibleCellHeapCellType, ModuleLoadingContext) \
    v(sentinelSpace, cellHeapCellType, JSSentinel) \
    v(syntheticModuleRecordSpace, syntheticModuleRecordHeapCellType, SyntheticModuleRecord) \
    v(jsMicrotaskDispatcherSpace, destructibleCellHeapCellType, JSMicrotaskDispatcher) \
    v(mapIteratorSpace, cellHeapCellType, JSMapIterator) \
    v(mapSpace, cellHeapCellType, JSMap) \
    v(moduleNamespaceObjectSpace, moduleNamespaceObjectHeapCellType, JSModuleNamespaceObject) \
    v(nativeStdFunctionSpace, nativeStdFunctionHeapCellType, JSNativeStdFunction) \
    v(proxyObjectSpace, cellHeapCellType, ProxyObject) \
    v(rawJSONObjectSpace, cellHeapCellType, JSRawJSONObject) \
    v(remoteFunctionSpace, cellHeapCellType, JSRemoteFunction) \
    v(scopedArgumentsTableSpace, destructibleCellHeapCellType, ScopedArgumentsTable) \
    v(setIteratorSpace, cellHeapCellType, JSSetIterator) \
    v(setSpace, cellHeapCellType, JSSet) \
    v(shadowRealmSpace, cellHeapCellType, ShadowRealmObject) \
    v(strictEvalActivationSpace, cellHeapCellType, StrictEvalActivation) \
    v(stringIteratorSpace, cellHeapCellType, JSStringIterator) \
    v(sourceCodeSpace, destructibleCellHeapCellType, JSSourceCode) \
    v(symbolSpace, destructibleCellHeapCellType, Symbol) \
    v(symbolObjectSpace, cellHeapCellType, SymbolObject) \
    v(templateObjectDescriptorSpace, destructibleCellHeapCellType, JSTemplateObjectDescriptor) \
    v(temporalDurationSpace, cellHeapCellType, TemporalDuration) \
    v(temporalInstantSpace, cellHeapCellType, TemporalInstant) \
    v(temporalPlainDateSpace, cellHeapCellType, TemporalPlainDate) \
    v(temporalPlainDateTimeSpace, cellHeapCellType, TemporalPlainDateTime) \
    v(temporalPlainTimeSpace, cellHeapCellType, TemporalPlainTime) \
    v(temporalZonedDateTimeSpace, cellHeapCellType, TemporalZonedDateTime) \
    v(uint8ArraySpace, cellHeapCellType, JSUint8Array) \
    v(uint8ClampedArraySpace, cellHeapCellType, JSUint8ClampedArray) \
    v(uint16ArraySpace, cellHeapCellType, JSUint16Array) \
    v(uint32ArraySpace, cellHeapCellType, JSUint32Array) \
    v(unlinkedEvalCodeBlockSpace, destructibleCellHeapCellType, UnlinkedEvalCodeBlock) \
    v(unlinkedFunctionCodeBlockSpace, destructibleCellHeapCellType, UnlinkedFunctionCodeBlock) \
    v(unlinkedModuleProgramCodeBlockSpace, destructibleCellHeapCellType, UnlinkedModuleProgramCodeBlock) \
    v(unlinkedProgramCodeBlockSpace, destructibleCellHeapCellType, UnlinkedProgramCodeBlock) \
    v(weakObjectRefSpace, cellHeapCellType, JSWeakObjectRef) \
    v(weakMapSpace, weakMapHeapCellType, JSWeakMap) \
    v(weakSetSpace, weakSetHeapCellType, JSWeakSet) \
    v(withScopeSpace, cellHeapCellType, JSWithScope) \
    v(wrapForValidIteratorSpace, cellHeapCellType, JSWrapForValidIterator) \
    v(promiseCombinatorsContextSpace, cellHeapCellType, JSPromiseCombinatorsContext) \
    v(promiseCombinatorsGlobalContextSpace, cellHeapCellType, JSPromiseCombinatorsGlobalContext) \
    v(slimPromiseReactionSpace, cellHeapCellType, JSSlimPromiseReaction) \
    v(fullPromiseReactionSpace, cellHeapCellType, JSFullPromiseReaction) \
    v(asyncFromSyncIteratorSpace, cellHeapCellType, JSAsyncFromSyncIterator) \
    v(regExpStringIteratorSpace, cellHeapCellType, JSRegExpStringIterator) \
    v(disposableStackSpace, cellHeapCellType, JSDisposableStack) \
    v(asyncDisposableStackSpace, cellHeapCellType, JSAsyncDisposableStack) \
    v(moduleLoaderSpace, destructibleCellHeapCellType, JSModuleLoader) \
    v(moduleLoaderPayloadSpace, cellHeapCellType, ModuleLoaderPayload) \
    v(moduleGraphLoadingStateSpace, destructibleCellHeapCellType, ModuleGraphLoadingState) \
    \
    FOR_EACH_JSC_WEBASSEMBLY_DYNAMIC_ISO_SUBSPACE(v)

#define FOR_EACH_JSC_DYNAMIC_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_DYNAMIC_COMMON_ISO_SUBSPACE(v) \
    FOR_EACH_JSC_DYNAMIC_STRUCTURE_ISO_SUBSPACE(v)

typedef HashCountedSet<JSCell*> ProtectCountSet;
typedef HashCountedSet<ASCIILiteral> TypeCountSet;

enum class HeapType : uint8_t { Small, Medium, Large };

class HeapUtil;

// Held by a thread while it has access to a heap. Only mutators have access, in the general sense of threads that
// mutate the heap's objects, not just a VM's main JS thread. The collector thread and marking helpers never do. Exists
// only for thread-safety analysis.
class WTF_CAPABILITY("heap access") HeapAccessHolderRole { };

class Heap {
    WTF_MAKE_NONCOPYABLE(Heap);
public:
    static JSC::Heap* heap(const JSValue); // 0 for immediate values
    static JSC::Heap* heap(const HeapCell*);

    bool isMarked(const void*);
    // In loops, pass markingVersion to avoid redundant loads
    static bool isMarked(HeapVersion markingVersion, const void*);
    static bool testAndSetMarked(HeapVersion, const void*);

    static inline size_t cellSize(const void*);

    void writeBarrier(const JSCell* from);
    void writeBarrier(const JSCell* from, JSValue to);
    void writeBarrier(const JSCell* from, JSCell* to);

    void mutatorFence();
    
    // Take this if you know that from->cellState() < barrierThreshold.
    JS_EXPORT_PRIVATE void writeBarrierSlowPath(const JSCell* from);
    JS_EXPORT_PRIVATE void writeBarrierSlowPath(const JSCell* from, JSCell* to);
    JS_EXPORT_PRIVATE StoredCellLog& storedCellLog() LIFETIME_BOUND;

    Heap(VM&, HeapType);
    ~Heap();
    HeapType heapType() const { return m_heapType; }
    void shutDown();
    void releaseDelayedReleasedObjects();

    VM& vm() const;

    MarkedSpace& objectSpace() LIFETIME_BOUND { return m_objectSpace; }
    JS_EXPORT_PRIVATE MarkedBlockCage& cage();
    JS_EXPORT_PRIVATE AlignedMemoryAllocator* cellAllocator();
    // The allocator that found no memory, or null for a table of the VM.
    bool tryCollectForExhaustedCage(GCDeferralContext*, AlignedMemoryAllocator*);
    bool isOutsideCage(AlignedMemoryAllocator*) const;
    void collectForExhaustedCage();
    bool tryUseReserveOfExhaustedCage(AlignedMemoryAllocator*);

    bool validatesCellVisits() const { return m_validatesCellVisits; }
    void setValidatesCellVisits(bool validates) { m_validatesCellVisits = validates; }
    MachineThreads& machineThreads() { return *m_machineThreads; }

    Collector& collector() LIFETIME_BOUND { return *m_collector; }
    const Collector& collector() const LIFETIME_BOUND { return *m_collector; }
    inline SlotVisitor& collectorSlotVisitor();

    JS_EXPORT_PRIVATE GCActivityCallback* fullActivityCallback();
    JS_EXPORT_PRIVATE GCActivityCallback* edenActivityCallback();

    JS_EXPORT_PRIVATE void setFullActivityCallback(RefPtr<GCActivityCallback>&&);
    JS_EXPORT_PRIVATE void setEdenActivityCallback(RefPtr<GCActivityCallback>&&);
    JS_EXPORT_PRIVATE void disableStopIfNecessaryTimer();

    JS_EXPORT_PRIVATE void setGarbageCollectionTimerEnabled(bool);
    JS_EXPORT_PRIVATE void scheduleOpportunisticFullCollection();

    IncrementalSweeper& sweeper() LIFETIME_BOUND { return m_sweeper.get(); }

    void addObserver(HeapObserver* observer) { m_observers.append(observer); }
    void removeObserver(HeapObserver* observer) { m_observers.removeFirst(observer); }

    MutatorState mutatorState() const { return m_mutatorState; }
    std::optional<CollectionScope> collectionScope() const { return m_collectionScope; }
    std::optional<CollectionScope> lastCollectionScope() const { return m_lastCollectionScope; }
    bool didSkipMarkingInLastCollection() const { return m_didSkipMarkingInLastCollection; }
#if USE(BUN_JSC_ADDITIONS)
    // The most recent collection boundary: the end of the last one, or the start of the one in progress.
    MonotonicTime lastGCBoundaryTime() const { return std::max(m_lastGCEndTime, m_currentGCStartTime); }
    // Live size of the heap (cells and extra memory) as of the last finished collection, eden or full.
    size_t sizeAfterLastCollection() const { return m_sizeAfterLastCollect; }
    // Everything the mutator has allocated (cells and reported extra memory), the current cycle included. Mutator thread only.
    uint64_t totalBytesAllocated() const { return m_bytesAllocatedInPastCycles + m_nonOversizedBytesAllocatedThisCycle + m_oversizedBytesAllocatedThisCycle; }
    // How much the mutator may allocate before the heap collects by itself: what updateAllocationLimits() decided after the last
    // collection. For an embedder that wants to say "this program is allocating a lot" in the heap's own terms and not in bytes
    // per second of its own choosing. Mutator thread only.
    size_t allocationBudgetThisCycle() { return effectiveMaxEdenSize(); }
#endif
    bool needCollectionEpilogue() const { return m_worldState.load() & needCollectionEpilogueBit; }
    // Whether this heap's world is stopped: its mutator, unless it is the conductor, and the compiler threads. Only
    // this heap's: while the conductor stops or resumes the heaps, others may still run. "WithWorldStopped" in this
    // class's asserts means this heap's world.
    bool worldIsStopped() const { return m_worldIsStopped; }
#if ASSERT_ENABLED
    // Asserts that the current thread has access to the heap and that the world is running. While the world is stopped,
    // the thread with access can act only as the conductor, not the access holder.
    // Note that this acquires the capability shared, so it does not establish that the current thread is the only one
    // with access; code that relies on that should call assertIsExclusiveAccessHolder() instead.
    JS_EXPORT_PRIVATE void assertIsAccessHolder() const WTF_ASSERTS_ACQUIRED_SHARED_CAPABILITY(m_accessHolderRole);
    // Like assertIsAccessHolder(), but also asserts that no other thread has access to the heap.
    // Note that this acquires the capability exclusively, so code that calls this relies on being the only thread
    // with access.
    JS_EXPORT_PRIVATE void assertIsExclusiveAccessHolder() const WTF_ASSERTS_ACQUIRED_CAPABILITY(m_accessHolderRole);
    JS_EXPORT_PRIVATE void assertIsExclusiveAccessHolderOrConductorWithWorldStopped() const;
    // For asserts that thread-safety analysis cannot express.
    inline bool currentThreadIsConductor() const;
#else
    ALWAYS_INLINE void assertIsAccessHolder() const WTF_ASSERTS_ACQUIRED_SHARED_CAPABILITY(m_accessHolderRole) { }
    ALWAYS_INLINE void assertIsExclusiveAccessHolder() const WTF_ASSERTS_ACQUIRED_CAPABILITY(m_accessHolderRole) { }
    ALWAYS_INLINE void assertIsExclusiveAccessHolderOrConductorWithWorldStopped() const { }
#endif

    // We're always busy on the collection threads. On the main thread, this returns true if we're
    // helping heap.
    JS_EXPORT_PRIVATE bool currentThreadIsDoingGCWork();
    
    typedef void (*CFinalizer)(JSCell*);
    JS_EXPORT_PRIVATE void addFinalizer(JSCell*, CFinalizer);
    using LambdaFinalizer = WTF::Function<void(JSCell*)>;
    JS_EXPORT_PRIVATE void addFinalizer(JSCell*, LambdaFinalizer);

    void notifyIsSafeToCollect();
    
    bool isShuttingDown() const { return m_isShuttingDown; }

    JS_EXPORT_PRIVATE void sweepSynchronously() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);

    // Queue up a collection. Returns immediately. This will not queue a collection if a collection
    // of equal or greater strength exists. Full collections are stronger than std::nullopt collections
    // and std::nullopt collections are stronger than Eden collections. std::nullopt means that the GC can
    // choose Eden or Full. This implies that if you request a GC while that GC is ongoing, nothing
    // will happen.
    JS_EXPORT_PRIVATE void collectAsync(GCRequest = GCRequest());
    
    // Queue up a collection and wait for it to complete. This won't return until you get your own
    // complete collection. For example, if there was an ongoing asynchronous collection at the time
    // you called this, then this would wait for that one to complete and then trigger your
    // collection and then return. In weird cases, there could be multiple GC requests in the backlog
    // and this will wait for that backlog before running its GC and returning.
    JS_EXPORT_PRIVATE void collectSync(GCRequest = GCRequest());
#if USE(BUN_JSC_ADDITIONS)
    // Lets the first `bytes` of allocation happen before the first collection is considered, for an embedder that knows
    // the program is about to build a large, entirely live object graph (loading a big precompiled module graph) where
    // early collections find nothing to free. Only widens the budget of the cycle in progress; once a collection has run,
    // sizing is back to the usual rules and minimums.
    JS_EXPORT_PRIVATE void setInitialAllocationBudget(size_t bytes);
#endif
    
    JS_EXPORT_PRIVATE void collect(Synchronousness, GCRequest = GCRequest());
    
    // Like collect(), but in the case of Async this will stopIfNecessary() and in the case of
    // Sync this will sweep synchronously.
    JS_EXPORT_PRIVATE void collectNow(Synchronousness, GCRequest = GCRequest());
    
    JS_EXPORT_PRIVATE void collectNowFullIfNotDoneRecently(Synchronousness);
    
    void collectIfNecessaryOrDefer(GCDeferralContext* = nullptr);

    void completeAllJITPlans();

    void reportBytesMarked(size_t bytes) { m_bytesMarkedThisCycle.exchangeAdd<MemoryOrder::Relaxed>(bytes); }

    // Note that:
    // 1. Use this API to report non-GC memory referenced by GC objects. Be sure to
    // call both of these functions: Calling only one may trigger catastropic
    // memory growth.
    // 2. Use this API may trigger JSRopeString::resolveRope. If this API need
    // to be used when resolving a rope string, then make sure to call this API
    // after the rope string is completely resolved.
    static bool shouldReportExtraMemory(size_t size) { return size > minExtraMemory; }
    void reportExtraMemoryAllocated(const JSCell* cell, size_t size)
    {
        if (size > minExtraMemory)
            reportExtraMemoryAllocatedSlowCase(nullptr, cell, size);
    }
    void reportExtraMemoryAllocated(GCDeferralContext* deferralContext, const JSCell* cell, size_t size)
    {
        if (size > minExtraMemory)
            reportExtraMemoryAllocatedSlowCase(deferralContext, cell, size);
    }
    JS_EXPORT_PRIVATE void reportExtraMemoryVisited(size_t);

#if ENABLE(RESOURCE_USAGE)
    // Use this API to report the subset of extra memory that lives outside this process.
    JS_EXPORT_PRIVATE void reportExternalMemoryVisited(size_t);
    size_t externalMemorySize() { return m_externalMemorySize; }
#endif

    // Use this API to report non-GC memory if you can't use the better API above.
    void deprecatedReportExtraMemory(size_t size)
    {
        if (size > minExtraMemory)
            deprecatedReportExtraMemorySlowCase(size);
    }

    JS_EXPORT_PRIVATE void reportAbandonedObjectGraph();

    JS_EXPORT_PRIVATE void protect(JSValue);
    JS_EXPORT_PRIVATE bool unprotect(JSValue); // True when the protect count drops to 0.
    
    JS_EXPORT_PRIVATE size_t extraMemorySize(); // Non-GC memory referenced by GC objects.
    JS_EXPORT_PRIVATE size_t size();
    JS_EXPORT_PRIVATE size_t capacity();
    JS_EXPORT_PRIVATE size_t objectCount();
    JS_EXPORT_PRIVATE size_t globalObjectCount();
    JS_EXPORT_PRIVATE size_t protectedObjectCount();
    JS_EXPORT_PRIVATE size_t protectedGlobalObjectCount();
    JS_EXPORT_PRIVATE TypeCountSet protectedObjectTypeCounts();
    JS_EXPORT_PRIVATE TypeCountSet objectTypeCounts();
    JS_EXPORT_PRIVATE size_t arrayBufferSize();

    HashSet<MarkedVectorBase*>& markListSet() { return m_markListSet; }

    template<typename Functor> inline void forEachProtectedCell(NOESCAPE const Functor&);
    template<typename Functor> inline void forEachCodeBlock(NOESCAPE const Functor&);
    template<typename Functor> inline void forEachCodeBlockIgnoringJITPlans(const AbstractLocker& codeBlockSetLocker, NOESCAPE const Functor&);

    StrongSet* strongSet() LIFETIME_BOUND { return &m_strongSet; }

    JS_EXPORT_PRIVATE void willStartIterating();
    JS_EXPORT_PRIVATE void didFinishIterating();

    Seconds lastFullGCLength() const { return m_lastFullGCLength; }
    Seconds lastEdenGCLength() const { return m_lastEdenGCLength; }

    size_t sizeBeforeLastEdenCollection() const { return m_sizeBeforeLastEdenCollect; }
    size_t sizeAfterLastEdenCollection() const { return m_sizeAfterLastEdenCollect; }
    size_t sizeBeforeLastFullCollection() const { return m_sizeBeforeLastFullCollect; }
    size_t sizeAfterLastFullCollection() const { return m_sizeAfterLastFullCollect; }

    void deleteAllCodeBlocks(DeleteAllCodeEffort, bool keepWhatNeedsParsing = false);
    void deleteAllUnlinkedCodeBlocks(DeleteAllCodeEffort, OptionSet<UnlinkedCodeToDelete> = UnlinkedCodeToDelete::Generated);

#if USE(BUN_JSC_ADDITIONS)
    // When a collection last began that found the mutator had allocated more than a trickle since the one before: the
    // mutator was at work then. Idle optimized code ages against this (CodeBlock::shouldJettisonDueToOldAge), and an
    // embedder can. Written by whichever thread runs the collection, read from any. ApproximateTime() (zero) until the
    // first such collection: a VM that has not allocated Options::optimizedCodeAgingQuietAllocationMB in total yet reads
    // as quiet since the epoch, which is the right answer for "has it been busy lately".
    ApproximateTime lastActiveCollectionTime() const { return m_lastActiveCollectionTime.load(std::memory_order_relaxed); }
    // Read once when the current (or last) collection began; CodeBlock aging measures against it instead of reading the
    // clock for every block it visits.
    ApproximateTime currentGCStartApproximateTime() const { return m_currentGCStartApproximateTime; }
    // The collection in progress was requested by the embedder because the application went idle (GCRequest::isIdle).
    bool isIdleCollection() const;
#endif

#if USE(BUN_JSC_ADDITIONS)
    // Moves the butterflies out of the sparse blocks of the Auxiliary subspace (those whose live bytes are at most
    // maximumOccupancy of a block) into denser ones, so that the sparse blocks die with the next full collection, which
    // the caller should request. For a program at rest; see the definition for the mechanism and for what is not moved.
    // Never asserts on the caller's state: if this is not a moment at which it can run, nothing happens and
    // AuxiliaryEvacuationResult::skipped says why.
    //
    // What this asks of an embedder: a raw pointer into an object's out-of-line storage (Butterfly*, the data() of
    // contiguous() / contiguousDouble() / contiguousInt32(), a WriteBarrier<Unknown>* to an out-of-line property or an
    // element) may be kept across a call that can reach this function only in a local variable or register of the VM's
    // own thread, where the conservative scan finds it and leaves the storage in place. Anything kept elsewhere (the C++
    // heap, another thread's stack) must be revalidated against JSObject::butterfly() afterwards, the way
    // JSArrayIterator revalidates. No thread may read a butterfly without holding the JSLock. Typed array vectors and
    // everything else in the Gigacage's primitive subspace are never moved: compiled code embeds their addresses.
    struct AuxiliaryEvacuationResult {
        ASCIILiteral skipped; // Null if the evacuation ran, otherwise the reason it did not.
        unsigned candidateBlocks { 0 };
        unsigned evacuatedBlocks { 0 };
        unsigned movedCells { 0 };
        unsigned pinnedCells { 0 };
        unsigned cellsWithoutSingleOwner { 0 };
        size_t movedBytes { 0 };
        Seconds duration;
    };
    JS_EXPORT_PRIVATE AuxiliaryEvacuationResult evacuateSparseAuxiliaryBlocks(double maximumOccupancy);
    void evacuateAuxiliaryBlocksIfDue();
#endif

    JS_EXPORT_PRIVATE void didAllocate(size_t);

    void addGCAwareJITStubRoutine(GCAwareJITStubRoutine*);

    void noteStringFoundOnStack(const JSString* string) { m_stringsFoundOnStack.add(string); }
    
    // bytesAlreadyReported is the part of the buffer that this heap has already counted as allocated, because the
    // buffer adopted storage that reportExtraMemoryAllocated() had reported. The first reference counts only the rest
    // as allocated. The size of the heap (extraMemorySize()) gets the whole buffer either way.
    void addReference(JSCell*, ArrayBuffer*, size_t bytesAlreadyReported = 0);
    JS_EXPORT_PRIVATE bool tryReserveCapacityForNewArrayBuffer();
    bool tryGrowListOfArrayBuffersEarly();
    
    bool isDeferred() const { return !!m_deferralDepth; }

    CodeBlockSet& codeBlockSet() { return *m_codeBlocks; }

#if USE(FOUNDATION)
    template<typename T> inline void releaseSoon(RetainPtr<T>&&);
#endif
#ifdef JSC_GLIB_API_ENABLED
    inline void releaseSoon(std::unique_ptr<JSCGLibWrapperObject>&&);
#endif

    JS_EXPORT_PRIVATE void registerWeakGCHashTable(WeakGCHashTable*);
    JS_EXPORT_PRIVATE void unregisterWeakGCHashTable(WeakGCHashTable*);
    void addDirtyWeakGCHashTable(WeakGCHashTable*);

    unsigned weakBlockCount() const { return m_weakBlockCount; }

    // Lets WeakSet::finalizeDeadHandles() and Weak::clearConcurrently() run off the mutator. A
    // sweep running finalizeDeadHandles() off the mutator must finish before the next collection
    // reaps. clearConcurrently() must run on a GC aware thread, one that stop-the-world pauses
    // halt, so it never runs while the world is stopped, which is when marking and reaping walk the
    // weak blocks. The marking helpers may still clear() with the world stopped, between the end of
    // marking and the conductor's reaping, when nothing walks the weak blocks; this lock serializes
    // the block releases those clears trigger.
    // Never hold it across a finalizer, since clearing a handle may take it.
    Lock& weakBlockLock() WTF_RETURNS_LOCK(m_weakBlockLock) { return m_weakBlockLock; }

#if ENABLE(RESOURCE_USAGE)
    size_t blockBytesAllocated() const { return m_blockBytesAllocated; }
#endif

    void didAllocateBlock(size_t capacity);
    void didFreeBlock(size_t capacity);
    
    bool mutatorShouldBeFenced() const { return m_mutatorShouldBeFenced; }
    const bool* addressOfMutatorShouldBeFenced() const LIFETIME_BOUND { return &m_mutatorShouldBeFenced; }

    // True while the collector or an optimizing compiler may follow pointers that the mutator stores.
    bool hasConcurrentReaders() const { return m_concurrentReaderCount.loadRelaxed(); }
    const void* addressOfConcurrentReaderCount() const LIFETIME_BOUND { return &m_concurrentReaderCount; }

    // Must be created by the mutator, before it hands work to the reader. Any thread can destroy it.
    class ConcurrentReaderScope {
        WTF_MAKE_NONCOPYABLE(ConcurrentReaderScope);
    public:
        explicit ConcurrentReaderScope(Heap& heap)
            : m_heap(heap)
        {
            m_heap.m_concurrentReaderCount.exchangeAdd(1);
        }

        ~ConcurrentReaderScope() { m_heap.m_concurrentReaderCount.exchangeSub(1); }

    private:
        Heap& m_heap;
    };
    
    unsigned barrierThreshold() const { return m_barrierThreshold; }
    const unsigned* addressOfBarrierThreshold() const LIFETIME_BOUND { return &m_barrierThreshold; }

    // If true, the GC believes that the mutator is currently messing with the heap. We call this
    // "having heap access". The GC may block if the mutator is in this state. If false, the GC may
    // currently be doing things to the heap that make the heap unsafe to access for the mutator.
    bool hasAccess() const { return m_worldState.loadRelaxed() & hasAccessBit; }
    
    // If the mutator does not currently have heap access, this function will acquire it. If the GC
    // is currently using the lack of heap access to do dangerous things to the heap then this
    // function will block, waiting for the GC to finish. It's not valid to call this if the mutator
    // already has heap access. The mutator is required to precisely track whether or not it has
    // heap access.
    //
    // It's totally fine to acquireAccess() upon VM instantiation and keep it that way. This is how
    // WebCore uses us. For most other clients, JSLock does acquireAccess()/releaseAccess() for you.
    void acquireAccess();
    
    // Releases heap access. If the GC is blocking waiting to do bad things to the heap, it will be
    // allowed to run now.
    //
    // Ordinarily, you should use the ReleaseHeapAccessScope to release and then reacquire heap
    // access. You should do this anytime you're about do perform a blocking operation, like waiting
    // on the ParkingLot.
    void releaseAccess();
    
    // This is like a super optimized way of saying:
    //
    //     releaseAccess()
    //     acquireAccess()
    //
    // The fast path is an inlined relaxed load and branch. The slow path will block the mutator if
    // the GC wants to do bad things to the heap.
    //
    // All allocations logically call this. As an optimization to improve GC progress, you can call
    // this anywhere that you can afford a load-branch and where an object allocation would have been
    // safe.
    //
    // The GC will also push a stopIfNecessary() event onto the runloop of the thread that
    // instantiated the VM whenever it wants the mutator to stop. This means that if you never block
    // but instead use the runloop to wait for events, then you could safely run in a mode where the
    // mutator has permanent heap access (like the DOM does). If you have good event handling
    // discipline (i.e. you don't block the runloop) then you can be sure that stopIfNecessary() will
    // already be called for you at the right times.
    inline void stopIfNecessary();
    
    // This gives the conn to the collector.
    void relinquishConn() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    
    bool mayNeedToStop() { return m_worldState.loadRelaxed() != hasAccessBit; }

    void performIncrement(size_t bytes);
    
    // This is a much stronger kind of stopping of the collector, and it may require waiting for a
    // while. This is meant to be a legacy API for clients of collectAllGarbage that expect that there
    // is no GC before or after that function call. After calling this, you are free to start GCs
    // yourself but you can be sure that none are running.
    //
    // This both prevents new collections from being started asynchronously and waits for any
    // outstanding collections to complete.
    void preventCollection();
    void allowCollection();
    
    uint64_t mutatorExecutionVersion() const { return m_mutatorExecutionVersion; }


    JS_EXPORT_PRIVATE void addMarkingConstraint(std::unique_ptr<MarkingConstraint>);
    
    HeapVerifier* verifier() const LIFETIME_BOUND { return m_verifier.get(); }
    
    void addGCCompletionCallback(const GCCompletionCallback&);
    void removeGCCompletionCallback(const GCCompletionCallback&);
    
    Seconds totalGCTime() const { return m_totalGCTime; }

    void appendPossiblyAccessedStringFromConcurrentThreadsOrGCOwnedDataScope(const JSString* owner, String&& string)
    {
        m_possiblyAccessedStringsFromConcurrentThreadsOrGCOwnedDataScope.constructAndAppend(owner, WTF::move(string));
    }

    void clearConcurrentRetainedDataIfPossible();

    inline bool isInPhase(CollectorPhase) const;

#if ENABLE(WEBASSEMBLY)
    // FIXME: We should have a way to clear Wasm::Callees pending destruction when the Module dies.
    void reportWasmCalleePendingDestruction(Ref<Wasm::Callee>&&);
    bool isWasmCalleePendingDestruction(Wasm::Callee&);

    const TinyBloomFilter<uintptr_t>& boxedWasmCalleeFilter() const { return m_boxedWasmCalleeFilter; }
    bool markWasmCalleeIfPending(Wasm::Callee*);
#endif


private:
    friend class AllocatingScope;
    friend class CollectingScope;
    friend class Collector;
    friend class DeferGC;
    friend class DeferGCForAWhile;
    friend class HeapUtil;
    friend class MarkStackMergingConstraint;
    friend class MarkedSpace;
    friend class RunningScope;
    friend class SlotVisitor;
    friend class SweepingScope;
    friend class VM;
    friend class WeakBlock;
    friend class WeakSet;


    friend class GCClient::Heap;

    static constexpr size_t minExtraMemory = 256;
    
    class CFinalizerOwner final : public WeakHandleOwner {
        FinalizeResult finalize(Handle<Unknown>, void* context) final;
    };

    class LambdaFinalizerOwner final : public WeakHandleOwner {
        FinalizeResult finalize(Handle<Unknown>, void* context) final;
    };

    Lock& lock() LIFETIME_BOUND { return m_lock; }

    void reportExtraMemoryAllocatedPossiblyFromAlreadyMarkedCell(const JSCell*, size_t);
    JS_EXPORT_PRIVATE void reportExtraMemoryAllocatedSlowCase(GCDeferralContext*, const JSCell*, size_t);
    JS_EXPORT_PRIVATE void deprecatedReportExtraMemorySlowCase(size_t);
    
    size_t totalBytesAllocatedThisCycle() { return m_nonOversizedBytesAllocatedThisCycle + m_oversizedBytesAllocatedThisCycle; }
    bool isEdenCollectionWithEmptyEden() const { return !m_hasAllocatedSinceLastCollection && m_collectionScope && m_collectionScope.value() == CollectionScope::Eden; }
    bool canSkipMarking() const;

    void checkConn(GCConductor);

    void collectInMutatorThread() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    void collectInMutatorThreadUntilDone();
    
    void stopThePeriphery() WTF_REQUIRES_CAPABILITY(conductorRole);
    void resumeThePeriphery() WTF_REQUIRES_CAPABILITY(conductorRole);
    
    // Returns true if the mutator is stopped, false if the mutator has the conn now.
    bool stopTheMutator();
    void resumeTheMutator();
    
    JS_EXPORT_PRIVATE void stopIfNecessarySlow();
    void stopIfNecessarySlow(unsigned extraStateBits) WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    
    void waitForCollector(NOESCAPE const ConstInvocable<bool()> auto& isDone) WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    
    JS_EXPORT_PRIVATE void acquireAccessSlow();
    JS_EXPORT_PRIVATE void releaseAccessSlow() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    void noteAccessAcquired();
    void noteAccessReleased() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
#if ASSERT_ENABLED
    // For asserts that accept either of two roles, which thread-safety analysis cannot express.
    bool currentThreadIsAccessHolder() const;
    // Whether the current thread acquired access, whether or not the world is currently stopped.
    bool currentThreadAcquiredAccess() const;
#endif

    bool handleNeedCollectionEpilogue(unsigned) WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    void handleNeedCollectionEpilogue() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);

    bool relinquishConn(unsigned) WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    // Not WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole): releaseAccessSlow() calls it after releasing access.
    void finishRelinquishingConn();
    
    void setNeedCollectionEpilogue() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void waitWhileNeedCollectionEpilogue();
    
    void setMutatorWaiting() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    void clearMutatorWaiting();
    
    void waitForMembershipChange(uint64_t ticket) WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    void waitForCollection(GCRequest::Ticket) WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    void waitForAllCollections() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    
    void willStartCollection(CollectionScope) WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    
    void gatherStackRoots(ConservativeRoots&) WTF_REQUIRES_SHARED_CAPABILITY(markerWithWorldStoppedRole);
    void gatherVMRoots(ConservativeRoots&) WTF_REQUIRES_SHARED_CAPABILITY(markerWithWorldStoppedRole);
    void beginMarking() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
#if ENABLE(WEBASSEMBLY)
    void beginMarkingWasmCallees() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void releaseUnmarkedWasmCallees() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
#endif
    void removeDeadCompilerWorklistEntries() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void rememberExecutingAndCompilingCodeBlocks() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void updateOldGenerationCellBytes(size_t bytesMarked) WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void endMarking() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void verifyHeapAfterMarking() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void reconcileCodeBlockOwnDataInParallel() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void reconcileWeakReferencesInParallel() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void destroyRetainedStringsInParallel() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void sweepArrayBuffersInParallel() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void pruneDeadReferences() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void prepareForAllocation() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);

    void cancelDeferredWorkIfNeeded() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void reapWeakHandles() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void reconcileWeakGCHashTables() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void snapshotUnswept() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void pruneUnusedSourceProviderCaches() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);

    template<typename CellType, typename CellSet>
    void reconcileWeakReferencesInMarkedCells(CellSet&, CollectionScope);

    void reconcileWeakReferencesAtGCEnd() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);

    void deleteUnmarkedCompiledCode() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void releaseUnusedSharedBaselineCode();
    JS_EXPORT_PRIVATE void addToRememberedSet(const JSCell*);
    void updateAllocationLimits();
    size_t memoryLimitForGrowth();
    void didFinishCollection() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void recordCollectionTime(Seconds duration) WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
#if USE(BUN_JSC_ADDITIONS)
    ASCIILiteral reasonNotToEvacuateAuxiliaryBlocksNow();
#endif
    void gatherExtraHeapData(HeapProfiler&) WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void removeDeadHeapSnapshotNodes(HeapProfiler&) WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void runCollectionEpilogue() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    void sweepAndClearCachesInEpilogue();
    void sweepEagerlyInEpilogue() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);
    
    void addDetachedWeakBlock(Locker<Lock>&, WeakBlock*) WTF_REQUIRES_LOCK(m_weakBlockLock);
    void releaseDetachedWeakBlock(Locker<Lock>&, WeakBlock*, IsConcurrent) WTF_REQUIRES_LOCK(m_weakBlockLock);
    void returnWeakBlockToPool(Locker<Lock>&, WeakBlock*, IsConcurrent) WTF_REQUIRES_LOCK(m_weakBlockLock);
    void addWeakBlockToPool(Locker<Lock>&, WeakBlock*) WTF_REQUIRES_LOCK(m_weakBlockLock);
    WeakBlock* takeWeakBlockFromPool() WTF_REQUIRES_LOCK(m_weakBlockLock);
    void trimWeakBlockPool() WTF_REQUIRES_LOCK(m_weakBlockLock);
    void trimPooledWeakBlocksAfterMarking() WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    void destroyAllPooledWeakBlocks() WTF_REQUIRES_LOCK(m_weakBlockLock);
    unsigned maxPooledWeakBlocks();

    inline void incrementDeferralDepth();
    inline void decrementDeferralDepth();
    inline void decrementDeferralDepthAndGCIfNeeded();
    JS_EXPORT_PRIVATE void decrementDeferralDepthAndGCIfNeededSlow();

    
    void forEachCodeBlockImpl(NOESCAPE const ScopedLambda<void(CodeBlock*)>&);
    void forEachCodeBlockIgnoringJITPlansImpl(const AbstractLocker& codeBlockSetLocker, NOESCAPE const ScopedLambda<void(CodeBlock*)>&);
    
    void setMutatorShouldBeFenced(bool value) WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);
    
    Vector<std::unique_ptr<MarkingConstraint>> createCoreConstraints();

    enum class MemoryThresholdCallType {
        Cached,
        Direct
    };

    bool overCriticalMemoryThreshold(MemoryThresholdCallType memoryThresholdCallType = MemoryThresholdCallType::Cached);

    // The eden this cycle is being paced against: m_maxEdenSize, capped to m_maxEdenSizeWhenCritical while we are
    // over the critical memory threshold, the same way collectIfNecessaryOrDefer() caps the bytes it allows per cycle.
    size_t effectiveMaxEdenSize();
    
    template<typename Visitor>
    void iterateExecutingAndCompilingCodeBlocks(Visitor&, NOESCAPE const Function<void(CodeBlock*)>&);
    
    template<typename Func, typename Visitor>
    void iterateExecutingAndCompilingCodeBlocksWithoutHoldingLocks(Visitor&, NOESCAPE const Func&) WTF_REQUIRES_SHARED_CAPABILITY(markerWithWorldStoppedRole);
    
    void dumpHeapStatisticsAtVMDestruction();
    void lastChanceToFinalize() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);

    bool shouldSweepSynchronously() WTF_REQUIRES_SHARED_CAPABILITY(m_accessHolderRole);


    Lock m_lock;
    const HeapType m_heapType;
    MutatorState m_mutatorState { MutatorState::Running };
    bool m_hasAllocatedSinceLastCollection { true };
    bool m_didSkipMarkingInLastCollection { false };
    bool m_validatesCellVisits { false };
    const size_t m_ramSize;
    const size_t m_minBytesPerCycle;

    // Sizes count the bytes of cells plus the extra memory they keep alive.
    // A size "after" a collection is measured when it ends. A size "before" a collection is estimated
    // when it starts: the size after the previous collection plus the bytes allocated since.
    // "This cycle" means since the last collection ended.
    size_t m_bytesAllocatedBeforeLastEdenCollect { 0 };
#if USE(BUN_JSC_ADDITIONS)
    std::atomic<ApproximateTime> m_lastActiveCollectionTime { ApproximateTime() };
    ApproximateTime m_currentGCStartApproximateTime;
    size_t m_bytesAllocatedSinceLastActiveCollection { 0 };
    uint64_t m_bytesAllocatedInPastCycles { 0 };
    bool m_isCollectionPrevented { false }; // Between preventCollection() and allowCollection(), which do not nest.
    bool m_auxiliaryEvacuationIsDue { false };
    HeapVersion m_lastAuxiliaryEvacuationVersion { 0 }; // The marking version (one per full collection) when cells were last moved.
#endif
    size_t m_sizeAfterLastCollect { 0 };
    size_t m_sizeAfterLastFullCollect { 0 };
    size_t m_sizeBeforeLastFullCollect { 0 };
    size_t m_sizeAfterLastEdenCollect { 0 };
    size_t m_sizeBeforeLastEdenCollect { 0 };

    size_t m_oversizedBytesAllocatedThisCycle { 0 };
    size_t m_lastOversizedAllocationThisCycle { 0 };

    size_t m_nonOversizedBytesAllocatedThisCycle { 0 };
    size_t m_bytesAbandonedSinceLastFullCollect { 0 };
    size_t m_maxEdenSize;
    size_t m_maxEdenSizeWhenCritical;
    size_t m_maxHeapSize;

    // The old generation's cells, in bytes: those the last Full collection marked, plus those each later
    // Eden collection marked. Old cells that die stay counted until the next Full collection.
    size_t m_oldGenerationCellBytes { 0 };
    size_t m_oldGenerationCellBytesAtStartOfLastFullCollect { 0 };
    // Bytes the visitors have marked this cycle, gathered for the End step.
    Atomic<size_t> m_bytesMarkedThisCycle { 0 };

    double m_incrementBalance { 0 };
    
    bool m_shouldDoOpportunisticFullCollection { false };
    bool m_isInOpportunisticTask { false };
    bool m_shouldDoFullCollection { false };
    Markable<CollectionScope> m_collectionScope;
    Markable<CollectionScope> m_lastCollectionScope;
#if USE(BUN_JSC_ADDITIONS)
    bool m_reenableEdenActivityCallback { false };
    bool m_reenableFullActivityCallback { false };
#endif

    MarkedSpace m_objectSpace;
    GCIncomingRefCountedSet<ArrayBuffer> m_arrayBuffers;
    size_t m_extraMemorySize { 0 };
    size_t m_deprecatedExtraMemorySize { 0 };
    size_t m_extraMemoryBytesSinceLastCollectionCheck { 0 };

    ProtectCountSet m_protectedValues;
    HashSet<MarkedVectorBase*> m_markListSet;

    const std::unique_ptr<MachineThreads> m_machineThreads;
    
    // The Collector this heap owns, which collects only this heap. Null with useGlobalGC.
    const std::unique_ptr<Collector> m_localCollector;
    // The Collector that collects this heap: m_localCollector, or the global Collector.
    Collector* const m_collector;
    std::unique_ptr<SlotVisitor> m_mutatorSlotVisitor;
    std::unique_ptr<MarkStackArray> m_mutatorMarkStack;
    std::unique_ptr<StoredCellLog> m_storedCellLog;
    
    StrongSet m_strongSet;
    const std::unique_ptr<CodeBlockSet> m_codeBlocks;
    std::unique_ptr<JITStubRoutineSet> m_jitStubRoutines;
    CFinalizerOwner m_cFinalizerOwner;
    LambdaFinalizerOwner m_lambdaFinalizerOwner;
    
    bool m_isSafeToCollect { false };
    bool m_isShuttingDown { false };
    bool m_mutatorShouldBeFenced { false };
    Lock m_wasmCalleesPendingDestructionLock;

    unsigned m_barrierThreshold { blackThreshold };

#if PLATFORM(MAC)
    Seconds m_lastFullGCLength { 2_ms };
    Seconds m_lastEdenGCLength { 2_ms };
#else
    Seconds m_lastFullGCLength { 10_ms };
    Seconds m_lastEdenGCLength { 10_ms };
#endif

    Lock m_weakBlockLock;
    Atomic<uint32_t> m_concurrentReaderCount { 0 }; // Fills padding so that the allocators after it keep their alignment.
    DoublyLinkedList<WeakBlock> m_detachedWeakBlocks WTF_GUARDED_BY_LOCK(m_weakBlockLock);
    DoublyLinkedList<WeakBlock> m_pooledWeakBlocks WTF_GUARDED_BY_LOCK(m_weakBlockLock);
    unsigned m_pooledWeakBlockCount WTF_GUARDED_BY_LOCK(m_weakBlockLock) { 0 };
    unsigned m_weakBlockCount { 0 };

#if ASSERT_ENABLED
    // JS_EXPORT_PRIVATE matches GCOwnedDataScope.h. Heap.h does not include it, so
    // whichever declaration a translation unit sees first has to carry the attribute:
    // adding dllimport in a redeclaration is an error under -Wdll-attribute-on-redeclaration.
    friend JS_EXPORT_PRIVATE void setTopGCOwnedDataScopeIfNeeded(const JSCell*, const void*);
    friend JS_EXPORT_PRIVATE void clearTopGCOwnedDataScopeIfNeeded(const JSCell*, const void*);
    const void* m_topGCOwnedDataScope { nullptr };
#endif
    // Use a SegmentedVector rather than a Vector because we don't want to have to copy in order to grow the buffer.
    // Since this list is walked once to deref all the strings
    // We don't need fast access.
    SegmentedVector<std::pair<const JSString*, String>, 256, 10, SegmentedVectorGrowthPolicy::Doubling> m_possiblyAccessedStringsFromConcurrentThreadsOrGCOwnedDataScope;
    HashSet<const JSString*> m_stringsFoundOnStack;
    
    RefPtr<GCActivityCallback> m_fullActivityCallback;
    RefPtr<GCActivityCallback> m_edenActivityCallback;
    const Ref<IncrementalSweeper> m_sweeper;
    const Ref<StopIfNecessaryTimer> m_stopIfNecessaryTimer;

    Vector<HeapObserver*> m_observers;
    
    Vector<GCCompletionCallback> m_gcCompletionCallbacks;
    
    std::unique_ptr<HeapVerifier> m_verifier;

#if USE(FOUNDATION)
    Vector<RetainPtr<CFTypeRef>> m_delayedReleaseObjects;
    unsigned m_delayedReleaseRecursionCount { 0 };
#endif
#ifdef JSC_GLIB_API_ENABLED
    Vector<std::unique_ptr<JSCGLibWrapperObject>> m_delayedReleaseObjects;
    unsigned m_delayedReleaseRecursionCount { 0 };
#endif
    unsigned m_deferralDepth { 0 };

    HashSet<WeakGCHashTable*> m_weakGCHashTables;
    SentinelLinkedList<WeakGCHashTable, BasicRawSentinelNode<WeakGCHashTable>> m_dirtyWeakGCHashTables;
    
#if ENABLE(WEBASSEMBLY)
    HashSet<Ref<Wasm::Callee>> m_wasmCalleesPendingDestruction WTF_GUARDED_BY_LOCK(m_wasmCalleesPendingDestructionLock);
    // We snapshot m_wasmCalleesPendingDestruction at the start of GC rather than consulting it
    // directly during scanning because new callees can be registered while we scan. Without the
    // snapshot, a callee could be added after we already passed its frame, never be recorded
    // as found on a stack, and be incorrectly destroyed.
    HashSet<const Wasm::Callee*> m_wasmCalleesPendingDestructionSnapshot;
    HashSet<const Wasm::Callee*> m_wasmCalleesFoundOnStacks;
    TinyBloomFilter<uintptr_t> m_boxedWasmCalleeFilter;
#endif

#if ENABLE(RESOURCE_USAGE)
    size_t m_blockBytesAllocated { 0 };
    size_t m_externalMemorySize { 0 };
#endif
    
    // Rules for mutatorHasConnBit, which says this heap's mutator has the conn: it conducts the Collector's phases at its
    // own polls, instead of the collector thread.
    // - A mutator takes the conn only while holding the Collector's m_threadLock, and only if no request is outstanding
    //   and the collector thread is not working, so that the two never both start serving a request.
    // - The collector thread hands the conn to a mutator without the lock. It does so while serving a request, and
    //   therefore, by the first rule, no mutator can be taking the conn at the same time.
    // - The collector thread checks this bit and starts sleeping without releasing the lock in between, so that the
    //   wake-up in the next rule comes either before its check or after it is asleep, never in between.
    // - A mutator gives the conn back without the lock, and only then wakes the collector thread under the lock.
    static constexpr unsigned mutatorHasConnBit = 1u << 0u;
    static constexpr unsigned stoppedBit = 1u << 1u; // Only set when !hasAccessBit
    static constexpr unsigned hasAccessBit = 1u << 2u;
    // Rules for needCollectionEpilogueBit, which says this heap's collection epilogue has yet to run:
    // - Only End sets it, once per collection, while the mutator is stopped or conducting.
    // - Only the mutator clears it, holding access, just before running the epilogue: at the resume edge after End if
    //   it conducted, or else when it next takes access.
    // - So the mutator never runs JS with it set, and it is clear before the heap's next collection begins: the
    //   collector thread cannot run the epilogue, having no access, so it waits for the bit to clear before the stop
    //   that begins a collection.
    static constexpr unsigned needCollectionEpilogueBit = 1u << 3u;
    static constexpr unsigned mutatorWaitingBit = 1u << 4u; // Allows the mutator to use this as a condition variable.
    Atomic<unsigned> m_worldState;
    NO_UNIQUE_ADDRESS HeapAccessHolderRole m_accessHolderRole;
#if ASSERT_ENABLED
    // For assertIsAccessHolder(): the thread that acquired access, or 0.
    Atomic<uint32_t> m_accessHolderThreadUID { 0 };
    // For assertIsExclusiveAccessHolder(): how many threads have access.
    Atomic<unsigned> m_accessHolderCount { 0 };
#endif
    bool m_worldIsStopped { false };

    bool m_mutatorHadAccessSinceLastStop { true };
    bool m_didDeferGCWork { false };

    uint64_t m_mutatorExecutionVersion { 0 };

    Lock m_cellsWithDeadWeakReferencesLock;
    Vector<FunctionExecutable*> m_functionExecutablesWithDeadWeakReferences WTF_GUARDED_BY_LOCK(m_cellsWithDeadWeakReferencesLock);
    Vector<SymbolTable*> m_symbolTablesWithDeadWeakReferences WTF_GUARDED_BY_LOCK(m_cellsWithDeadWeakReferencesLock);

    MonotonicTime m_lastGCEndTime;
    MonotonicTime m_currentGCStartTime;
    MonotonicTime m_lastFullGCEndTime;
    Seconds m_totalGCTime;
    
    uintptr_t m_barriersExecuted { 0 };
    

#if USE(MEMORY_FOOTPRINT_API)
    unsigned m_percentAvailableMemoryCachedCallCount { 0 };
    bool m_overCriticalMemoryThreshold { false };
#endif

public:
    // HeapCellTypes
    HeapCellType auxiliaryHeapCellType;
    HeapCellType immutableButterflyHeapCellType;
    HeapCellType cellHeapCellType;
    HeapCellType destructibleCellHeapCellType;
    IsoHeapCellType apiGlobalObjectHeapCellType;
    IsoHeapCellType callbackConstructorHeapCellType;
    IsoHeapCellType callbackGlobalObjectHeapCellType;
    IsoHeapCellType callbackObjectHeapCellType;
    IsoHeapCellType customGetterFunctionHeapCellType;
    IsoHeapCellType customSetterFunctionHeapCellType;
    IsoHeapCellType errorInstanceHeapCellType;
    IsoHeapCellType finalizationRegistryCellType;
    IsoHeapCellType globalLexicalEnvironmentHeapCellType;
    IsoHeapCellType globalObjectHeapCellType;
    IsoHeapCellType injectedScriptHostSpaceHeapCellType;
    IsoHeapCellType javaScriptCallFrameHeapCellType;
    IsoHeapCellType jsModuleRecordHeapCellType;
    IsoHeapCellType syntheticModuleRecordHeapCellType;
    IsoHeapCellType moduleNamespaceObjectHeapCellType;
    IsoHeapCellType nativeStdFunctionHeapCellType;
    IsoInlinedHeapCellType<JSString> stringHeapCellType;
    IsoInlinedHeapCellType<JSRopeString> ropeStringHeapCellType;
    IsoHeapCellType weakMapHeapCellType;
    IsoHeapCellType weakSetHeapCellType;
    JSDestructibleObjectHeapCellType destructibleObjectHeapCellType;
#if JSC_OBJC_API_ENABLED
    IsoHeapCellType apiWrapperObjectHeapCellType;
    IsoHeapCellType objCCallbackFunctionHeapCellType;
#endif
#ifdef JSC_GLIB_API_ENABLED
    IsoHeapCellType apiWrapperObjectHeapCellType;
    IsoHeapCellType callbackAPIWrapperGlobalObjectHeapCellType;
    IsoHeapCellType jscCallbackFunctionHeapCellType;
#endif
    IsoHeapCellType intlCollatorHeapCellType;
    IsoHeapCellType intlDateTimeFormatHeapCellType;
    IsoHeapCellType intlDisplayNamesHeapCellType;
    IsoHeapCellType intlDurationFormatHeapCellType;
    IsoHeapCellType intlListFormatHeapCellType;
    IsoHeapCellType intlLocaleHeapCellType;
    IsoHeapCellType intlNumberFormatHeapCellType;
    IsoHeapCellType intlPluralRulesHeapCellType;
    IsoHeapCellType intlRelativeTimeFormatHeapCellType;
    IsoHeapCellType intlSegmentIteratorHeapCellType;
    IsoHeapCellType intlSegmenterHeapCellType;
    IsoHeapCellType intlSegmentsHeapCellType;
#if ENABLE(FFI)
    IsoHeapCellType ffiFunctionHeapCellType;
    IsoHeapCellType ffiCallbackHeapCellType;
#endif
#if ENABLE(WEBASSEMBLY)
    IsoHeapCellType webAssemblyExceptionHeapCellType;
    IsoHeapCellType webAssemblyFunctionHeapCellType;
    IsoHeapCellType webAssemblyGlobalHeapCellType;
    // We can use IsoHeapCellType for instances because it's allocated out of a PreciseSubspace reserved for just instances.
    IsoHeapCellType webAssemblyInstanceHeapCellType;
    IsoHeapCellType webAssemblyMemoryHeapCellType;
    IsoHeapCellType webAssemblyModuleHeapCellType;
    IsoHeapCellType webAssemblyModuleRecordHeapCellType;
    IsoHeapCellType webAssemblyTableHeapCellType;
    IsoHeapCellType webAssemblyTagHeapCellType;
#endif

    // AlignedMemoryAllocators
    std::unique_ptr<FastMallocAlignedMemoryAllocator> fastMallocAllocator;
#if BUSE(HARDENED_MALLOC)
    std::unique_ptr<FastMallocAlignedMemoryAllocator> fastMallocCellAllocator;
#endif
    std::unique_ptr<GigacageAlignedMemoryAllocator> primitiveGigacageAllocator;
    std::unique_ptr<StructureAlignedMemoryAllocator> structureAllocator;
    std::unique_ptr<CagedAlignedMemoryAllocator> cagedAllocator;

    // Subspaces
    CompleteSubspace primitiveGigacageAuxiliarySpace; // Typed arrays, strings, bitvectors, etc go here.
    CompleteSubspace auxiliarySpace; // Butterflies, arrays of JSValues, etc go here.
    CompleteSubspace immutableButterflyAuxiliarySpace; // JSCellButterfly goes here.

    // We make cross-cutting assumptions about typed arrays being in the primitive Gigacage and butterflies
    // being in the JSValue gigacage. For some types, it's super obvious where they should go, and so we
    // can hardcode that fact. But sometimes it's not clear, so we abstract it by having a Gigacage::Kind
    // constant somewhere.
    // FIXME: Maybe it would be better if everyone abstracted this?
    // https://bugs.webkit.org/show_bug.cgi?id=175248
    ALWAYS_INLINE CompleteSubspace& gigacageAuxiliarySpace(Gigacage::Kind kind) LIFETIME_BOUND
    {
        switch (kind) {
        case Gigacage::Primitive:
            return primitiveGigacageAuxiliarySpace;
        case Gigacage::NumberOfKinds:
            break;
        }
        RELEASE_ASSERT_NOT_REACHED();
        return primitiveGigacageAuxiliarySpace;
    }
    
    // Whenever possible, use subspaceFor<CellType>(vm) to get one of these subspaces.
    CompleteSubspace cellSpace;
#if BUSE(HARDENED_MALLOC)
    CompleteSubspace arrayWithStorageCellSpace;
    CompleteSubspace bigIntCellSpace;
    CompleteSubspace savedFrameCellSpace;
    CompleteSubspace compactTableCellSpace;

    // Each of these kinds of cells lies apart from the other cells.
    CompleteSubspace& arrayWithStorageSpace() LIFETIME_BOUND { return arrayWithStorageCellSpace; }
    CompleteSubspace& bigIntSpace() LIFETIME_BOUND { return bigIntCellSpace; }
    CompleteSubspace& savedFrameSpace() LIFETIME_BOUND { return savedFrameCellSpace; }
    CompleteSubspace& compactTableSpace() LIFETIME_BOUND { return compactTableCellSpace; }
#else
    CompleteSubspace& arrayWithStorageSpace() LIFETIME_BOUND { return cellSpace; }
    CompleteSubspace& bigIntSpace() LIFETIME_BOUND { return cellSpace; }
    CompleteSubspace& savedFrameSpace() LIFETIME_BOUND { return cellSpace; }
    CompleteSubspace& compactTableSpace() LIFETIME_BOUND { return cellSpace; }
#endif
    CompleteSubspace destructibleObjectSpace;

#define DECLARE_ISO_SUBSPACE(name, heapCellType, type) \
    IsoSubspace name;

    FOR_EACH_JSC_ISO_SUBSPACE(DECLARE_ISO_SUBSPACE)
#undef DECLARE_ISO_SUBSPACE

#define DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER(name, heapCellType, type) \
    template<SubspaceAccess mode> \
    IsoSubspace* name() \
    { \
        if (m_##name || mode == SubspaceAccess::Concurrently) \
            return m_##name.get(); \
        return name##Slow(); \
    } \
    JS_EXPORT_PRIVATE IsoSubspace* name##Slow(); \
    std::unique_ptr<IsoSubspace> m_##name;

    FOR_EACH_JSC_DYNAMIC_ISO_SUBSPACE(DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER)
#undef DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER
    
#define DYNAMIC_SPACE_AND_SET_DEFINE_MEMBER(name, type) \
    template<SubspaceAccess mode> \
    IsoSubspace* name() \
    { \
        if (auto* spaceAndSet = m_##name.get()) \
            return &spaceAndSet->space; \
        if (mode == SubspaceAccess::Concurrently) \
            return nullptr; \
        return name##Slow(); \
    } \
    IsoSubspace* name##Slow(); \
    std::unique_ptr<type> m_##name;
    
    struct SpaceAndSet {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(SpaceAndSet);

        IsoSubspace space;
        IsoCellSet set;
        
        template<typename... Arguments>
        SpaceAndSet(Arguments&&... arguments)
            : space(std::forward<Arguments>(arguments)...)
            , set(space)
        {
        }
        
        static IsoCellSet& setFor(Subspace& space)
        {
            return *std::bit_cast<IsoCellSet*>(
                std::bit_cast<char*>(&space) -
                OBJECT_OFFSETOF(SpaceAndSet, space) +
                OBJECT_OFFSETOF(SpaceAndSet, set));
        }
    };

    using CodeBlockSpaceAndSet = SpaceAndSet;
    CodeBlockSpaceAndSet codeBlockSpaceAndSet;

    template<typename Func>
    void forEachCodeBlockSpace(NOESCAPE const Func& func)
    {
        func(codeBlockSpaceAndSet);
    }

    struct ScriptExecutableSpaceAndSets {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(ScriptExecutableSpaceAndSets);

        IsoSubspace space;
        IsoCellSet clearableCodeSet;
        IsoCellSet outputConstraintsSet;
        IsoCellSet weakReconciliationSet;

        template<typename... Arguments>
        ScriptExecutableSpaceAndSets(Arguments&&... arguments)
            : space(std::forward<Arguments>(arguments)...)
            , clearableCodeSet(space)
            , outputConstraintsSet(space)
            , weakReconciliationSet(space)
        {
        }

        static ScriptExecutableSpaceAndSets& setAndSpaceFor(Subspace& space)
        {
            return *std::bit_cast<ScriptExecutableSpaceAndSets*>(
                std::bit_cast<char*>(&space) -
                OBJECT_OFFSETOF(ScriptExecutableSpaceAndSets, space));
        }

        static IsoCellSet& clearableCodeSetFor(Subspace& space) { return setAndSpaceFor(space).clearableCodeSet; }
        static IsoCellSet& outputConstraintsSetFor(Subspace& space) { return setAndSpaceFor(space).outputConstraintsSet; }
        static IsoCellSet& weakReconciliationSetFor(Subspace& space) { return setAndSpaceFor(space).weakReconciliationSet; }
    };

    DYNAMIC_SPACE_AND_SET_DEFINE_MEMBER(evalExecutableSpace, ScriptExecutableSpaceAndSets)
    DYNAMIC_SPACE_AND_SET_DEFINE_MEMBER(moduleProgramExecutableSpace, ScriptExecutableSpaceAndSets)
    ScriptExecutableSpaceAndSets functionExecutableSpaceAndSet;
    ScriptExecutableSpaceAndSets programExecutableSpaceAndSet;

    template<typename Func>
    void forEachScriptExecutableSpace(NOESCAPE const Func& func)
    {
        if (m_evalExecutableSpace)
            func(*m_evalExecutableSpace);
        func(functionExecutableSpaceAndSet);
        if (m_moduleProgramExecutableSpace)
            func(*m_moduleProgramExecutableSpace);
        func(programExecutableSpaceAndSet);
    }

    using UnlinkedFunctionExecutableSpaceAndSet = SpaceAndSet;
    UnlinkedFunctionExecutableSpaceAndSet unlinkedFunctionExecutableSpaceAndSet;

#undef DYNAMIC_SPACE_AND_SET_DEFINE_MEMBER

#define DEFINE_NON_ISO_SUBSPACE_MEMBER(name, heapCellType, type, SubspaceType) \
    template<SubspaceAccess mode> \
    SubspaceType* name() \
    { \
        if (m_##name || mode == SubspaceAccess::Concurrently) \
            return m_##name.get(); \
        return name##Slow(); \
    } \
    JS_EXPORT_PRIVATE SubspaceType* name##Slow(); \
    std::unique_ptr<SubspaceType> m_##name;

    FOR_EACH_JSC_DYNAMIC_NON_ISO_SUBSPACE(DEFINE_NON_ISO_SUBSPACE_MEMBER)
#undef DEFINE_NON_ISO_SUBSPACE_MEMBER

};

namespace GCClient {

class Heap {
    WTF_MAKE_NONCOPYABLE(Heap);
public:
    Heap(JSC::Heap&);
    ~Heap();

    inline VM& vm() const;
    JSC::Heap& server() { return m_server; }

    // FIXME GlobalGC: need a GCClient::Heap::lastChanceToFinalize() and in there,
    // relinquish memory from the IsoSubspace LocalAllocators back to the server.
    // Currently, this is being handled by BlockDirectory::stopAllocatingForGood().

private:
    JSC::Heap& m_server;

#define DECLARE_ISO_SUBSPACE(name, heapCellType, type) \
    IsoSubspace name;

    FOR_EACH_JSC_ISO_SUBSPACE(DECLARE_ISO_SUBSPACE)
#undef DECLARE_ISO_SUBSPACE

#define DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_IMPL(name, heapCellType, type) \
    template<SubspaceAccess mode> \
    IsoSubspace* name() \
    { \
        if (m_##name || mode == SubspaceAccess::Concurrently) \
            return m_##name.get(); \
        return name##Slow(); \
    } \
    JS_EXPORT_PRIVATE IsoSubspace* name##Slow(); \
    std::unique_ptr<IsoSubspace> m_##name;

#define DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER(name) \
    DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_IMPL(name, unused, unused2)

    FOR_EACH_JSC_DYNAMIC_ISO_SUBSPACE(DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_IMPL)

    DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER(evalExecutableSpace)
    DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER(moduleProgramExecutableSpace)

#undef DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER_IMPL
#undef DEFINE_DYNAMIC_ISO_SUBSPACE_MEMBER

    IsoSubspace codeBlockSpace;
    IsoSubspace functionExecutableSpace;
    IsoSubspace programExecutableSpace;
    IsoSubspace unlinkedFunctionExecutableSpace;


    friend class JSC::VM;
};

} // namespace GCClient

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
