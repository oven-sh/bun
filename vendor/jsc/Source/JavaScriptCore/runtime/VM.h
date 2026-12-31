/*
 * Copyright (C) 2008-2025 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer. 
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution. 
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission. 
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(AOT)
#include <JavaScriptCore/AOTVMState.h>
#endif
#include <JavaScriptCore/ArrayConventions.h>
#include <JavaScriptCore/ConcurrentJSLock.h>
#include <JavaScriptCore/DFGDoesGCCheck.h>
#include <JavaScriptCore/ExceptionEventLocation.h>
#include <JavaScriptCore/FunctionHasExecutedCache.h>
#include <JavaScriptCore/Heap.h>
#include <JavaScriptCore/ImplementationVisibility.h>
#include <JavaScriptCore/IndexingType.h>
#include <JavaScriptCore/Integrity.h>
#include <JavaScriptCore/Interpreter.h>
#include <JavaScriptCore/JSDateMath.h>
#include <JavaScriptCore/KeyAtomStringCache.h>
#include <JavaScriptCore/NativeFunction.h>
#include <JavaScriptCore/NonLatin1SingleCharacterStringCache.h>
#include <JavaScriptCore/NumericStrings.h>
#include <JavaScriptCore/PropertyRun.h>
#include <JavaScriptCore/SmallStrings.h>
#include <JavaScriptCore/StringReplaceCache.h>
#include <JavaScriptCore/StrongForward.h>
#include <JavaScriptCore/VMThreadContext.h>
#include <JavaScriptCore/WeakGCMap.h>
#include <JavaScriptCore/WriteBarrier.h>
#include <wtf/ApproximateTime.h>
#include <wtf/BumpPointerAllocator.h>
#include <wtf/CheckedArithmetic.h>
#include <wtf/Compiler.h>
#include <wtf/HashCountedSet.h>
#include <wtf/LazyRef.h>
#include <wtf/LazyUniqueRef.h>
#include <wtf/Lock.h>
#include <wtf/MallocPtr.h>
#include <wtf/ObjectIdentifier.h>
#include <wtf/RobinHoodHashSet.h>
#include <wtf/ScopedLambda.h>
#include <wtf/ThreadSafeRefCountedWithSuppressingSaferCPPChecking.h>
#include <wtf/WeakRandom.h>
#include <wtf/text/AdaptiveStringSearcher.h>

#if ENABLE(WEBASSEMBLY)
#include <JavaScriptCore/WasmContext.h>
#endif

#if ENABLE(JIT)
#include <JavaScriptCore/ThunkGenerator.h>
#endif

#include "LineColumn.h"

#if ENABLE(REGEXP_TRACING)
#include <wtf/ListHashSet.h>
#endif

// Enable the Objective-C API for platforms with a modern runtime. This has to match exactly what we
// have in JSBase.h.
#if !defined(JSC_OBJC_API_ENABLED)
#if (defined(__clang__) && defined(__APPLE__) && (defined(__MAC_OS_X_VERSION_MIN_REQUIRED) || (defined(TARGET_OS_IPHONE) && TARGET_OS_IPHONE)))
#define JSC_OBJC_API_ENABLED 1
#else
#define JSC_OBJC_API_ENABLED 0
#endif
#endif

namespace WTF {
class PrivateSymbolImpl;
class RunLoop;
class SimpleStats;
class StackTrace;
class Stopwatch;
class SymbolImpl;
class UniquedStringImpl;
} // namespace WTF
using WTF::PrivateSymbolImpl;
using WTF::SimpleStats;
using WTF::StackTrace;

namespace JSC {

class ArgList;
class BuiltinExecutables;
class BytecodeIntrinsicRegistry;
class CallFrame;
enum class CallMode;
enum class CommonJITThunkID : uint16_t;
struct CheckpointOSRExitSideState;
class CodeBlock;
class CodeCache;
class DecoderStringTable;
class PersistentBytecodePayloads;
enum class CodeSpecializationKind : uint8_t;
class CompactTDZEnvironmentMap;
class ConservativeRoots;
class ControlFlowProfiler;
class CrossTaskToken;
class Exception;
class ExceptionScope;
class FuzzerAgent;
class HasOwnPropertyCache;
class HeapAnalyzer;
class HeapProfiler;
class IntlCache;
enum Intrinsic : uint8_t;
class JSArrayBufferView;
class JSCellButterfly;
class JSDestructibleObjectHeapCellType;
class JSGlobalObject;
class JSSentinel;
struct CallSiteData;
class JSLock;
class JSObject;
struct JSPIContext;
class JSPromise;
class JSPropertyNameEnumerator;
class JITSizeStatistics;
class JITThunks;
class MegamorphicCache;
class JSONCache;
class MicrotaskCallCache;
class MicrotaskQueue;
class NativeExecutable;
#if USE(BUN_JSC_ADDITIONS)
class QueuedTask;
enum class InternalMicrotask : uint8_t;
namespace FFI { class CallbackEntryScope; }
#endif
class Debugger;
class DeferredWorkTimer;
class PinballCompletion;
class RegExp;
class RegExpCache;
class Register;
#if ENABLE(SAMPLING_PROFILER)
class SamplingProfiler;
#endif
class ShadowChicken;
class SharedJITStubSet;
class SourceProvider;
class SourceProviderCache;
enum class SourceTaintedOrigin : uint8_t;
class StackFrame;
class StringSplitCache;
class Structure;
class Symbol;
class TypedArrayController;
class VMEntryScope;
class TypeProfiler;
class TypeProfilerLog;
class TerminationDeadline;
class TerminationDeadlineSet;
class Watchdog;
class WatchpointSet;
class Waiter;

constexpr bool validateDFGDoesGC = ENABLE_DFG_DOES_GC_VALIDATION;

#if USE(BUN_JSC_ADDITIONS)
using StackTraceAppenderFunction = WTF::Function<void(VM&, JSCell* owner, Vector<StackFrame>& stackTrace, size_t maxToAppend)>;
using ErrorInfoFunction = WTF::Function<String(VM&, Vector<StackFrame>& stackTrace, unsigned& line, unsigned& column, String& sourceURL)>;
using ErrorInfoFunctionJSValue = WTF::Function<JSValue(VM&, Vector<StackFrame>& stackTrace, unsigned& line, unsigned& column, String& sourceURL, JSC::JSObject*)>;
#endif

#if ENABLE(FTL_JIT)
namespace FTL {
class Thunks;
}
#endif // ENABLE(FTL_JIT)
namespace Profiler {
class Database;
}
namespace DOMJIT {
class Signature;
}

#if ENABLE(WEBASSEMBLY)
class JSWebAssemblyInstance;
class WebAssemblyGCStructure;
namespace Wasm {
class IPIntCallee;
class RTT;
#if ENABLE(WEBASSEMBLY_DEBUGGER)
struct DebugState;
#endif
}
#endif

struct EntryFrame;

typedef uint8_t IndexingType;

DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(VM);

struct ScratchBuffer {
    ScratchBuffer()
    {
        u.m_activeLength = 0;
    }

    static ScratchBuffer* create(size_t size)
    {
        ScratchBuffer* result = new (VMMalloc::malloc(ScratchBuffer::allocationSize(size))) ScratchBuffer;
        return result;
    }

    static ScratchBuffer* fromData(void* buffer)
    {
        return std::bit_cast<ScratchBuffer*>(static_cast<char*>(buffer) - OBJECT_OFFSETOF(ScratchBuffer, m_buffer));
    }

    static size_t allocationSize(Checked<size_t> bufferSize) { return sizeof(ScratchBuffer) + bufferSize; }
    void setActiveLength(size_t activeLength) { u.m_activeLength = activeLength; }
    size_t activeLength() const { return u.m_activeLength; };
    size_t* addressOfActiveLength() { return &u.m_activeLength; };
    void* dataBuffer() { return m_buffer; }

    union {
        size_t m_activeLength;
        double pad; // Make sure m_buffer is double aligned.
    } u;
    void* m_buffer[0];
};

class ActiveScratchBufferScope {
public:
    ActiveScratchBufferScope(ScratchBuffer*, size_t activeScratchBufferSizeInJSValues);
    ~ActiveScratchBufferScope();

private:
    ScratchBuffer* m_scratchBuffer;
};

enum VMIdentifierType { };
using VMIdentifier = AtomicObjectIdentifier<VMIdentifierType>;

class VM : public ThreadSafeRefCountedWithSuppressingSaferCPPChecking<VM> {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(VM, VM);
public:
    enum class VMType { Default, APIContextGroup };

    struct ClientData {
        JS_EXPORT_PRIVATE virtual ~ClientData() { };

        JS_EXPORT_PRIVATE virtual String overrideSourceURL(const StackFrame&, const String& originalSourceURL) const = 0;

        // Called after marking and before sweeping, alongside the cell types the Heap reconciles
        // itself. The client owns the subspaces for its own cell types, so it has to visit the
        // marked cells of those that hold weak references and settle them.
        virtual void reconcileWeakReferencesAtGCEnd(VM&, CollectionScope) { }

        virtual bool isWebCoreJSClientData() const { return false; }
        virtual DecoderStringTable* decoderStringTable() { return nullptr; }
    };

    bool usingAPI() { return vmType != VMType::Default; }

    JS_EXPORT_PRIVATE static Ref<VM> create(HeapType = HeapType::Small, WTF::RunLoop* = nullptr);
    JS_EXPORT_PRIVATE static RefPtr<VM> tryCreate(HeapType = HeapType::Small, WTF::RunLoop* = nullptr);
    static Ref<VM> createContextGroup(HeapType = HeapType::Small);
    JS_EXPORT_PRIVATE ~VM();

    Watchdog* watchdog() { return m_watchdog.getIfExists(); }
    Watchdog& ensureWatchdog() { return m_watchdog.get(*this); }

    HeapProfiler* heapProfiler() { return m_heapProfiler.getIfExists(); }
    HeapProfiler& ensureHeapProfiler() { return m_heapProfiler.get(*this); }

    WTF::AdaptiveStringSearcherTables& adaptiveStringSearcherTables() { return m_stringSearcherTables.get(*this); }

    uint64_t& recentLatin1JSONStringifyLengths() LIFETIME_BOUND { return m_recentLatin1JSONStringifyLengths; }
    uint64_t& recentUTF16JSONStringifyLengths() LIFETIME_BOUND { return m_recentUTF16JSONStringifyLengths; }

    bool isAnalyzingHeap() const { return m_activeHeapAnalyzer; }
    HeapAnalyzer* activeHeapAnalyzer() const { return m_activeHeapAnalyzer; }
    void setActiveHeapAnalyzer(HeapAnalyzer* analyzer) { m_activeHeapAnalyzer = analyzer; }

#if ENABLE(SAMPLING_PROFILER)
    SamplingProfiler* samplingProfiler() LIFETIME_BOUND { return m_samplingProfiler.get(); }
    JS_EXPORT_PRIVATE SamplingProfiler& ensureSamplingProfiler(Ref<WTF::Stopwatch>&&) LIFETIME_BOUND;

    JS_EXPORT_PRIVATE void enableSamplingProfiler();
    JS_EXPORT_PRIVATE void disableSamplingProfiler();
    JS_EXPORT_PRIVATE RefPtr<JSON::Value> takeSamplingProfilerSamplesAsJSON();
#endif

    FuzzerAgent* fuzzerAgent() const LIFETIME_BOUND { return m_fuzzerAgent.get(); }
    void setFuzzerAgent(std::unique_ptr<FuzzerAgent>&&);

    VMIdentifier identifier() const { return m_identifier; }
    bool isEntered() const { return !!entryScope; }

    // Changes whenever the VM is entered while not already entered. If the VM was not entered at two moments and this
    // count is the same at both, no JavaScript ran between them.
    uint64_t outermostEntryCount() const { return m_outermostEntryCount; }

    inline CallFrame* topJSCallFrame() const;
    JS_EXPORT_PRIVATE JSGlobalObject* topFrameGlobalObject();

    // Global object in which execution began.
    NODELETE JS_EXPORT_PRIVATE JSGlobalObject* deprecatedVMEntryGlobalObject(JSGlobalObject*) const;

    WeakRandom& random() LIFETIME_BOUND { return m_random; }
    WeakRandom& heapRandom() LIFETIME_BOUND { return m_heapRandom; }
    Integrity::Random& integrityRandom() LIFETIME_BOUND { return m_integrityRandom; }

    template<typename Type, typename Functor>
    Type& ensureSideData(void* key, NOESCAPE const Functor&);

    bool hasTerminationRequest() const { return m_hasTerminationRequest; }
    void clearHasTerminationRequest()
    {
        m_hasTerminationRequest = false;
        clearEntryScopeService(ConcurrentEntryScopeService::ResetTerminationRequest);
#if ENABLE(AOT)
        if (hasCompiledCode())
            traps().didClearTerminationRequest();
#endif
    }
    NODELETE void setHasTerminationRequest();

    bool executionForbidden() const { return m_executionForbidden; }
    void setExecutionForbidden() { m_executionForbidden = true; }

    static JS_EXPORT_PRIVATE JSValue checkVMEntryPermission();

    // Setting this means that the VM can never recover from a TerminationException.
    // Currently, we'll only set this for worker threads. Ideally, we want this
    // to always be true. However, we're only limiting it to workers for now until
    // we can be sure that clients using the JSC watchdog (which uses termination)
    // isn't broken by this change.
    void forbidExecutionOnTermination() { m_executionForbiddenOnTermination = true; }

    JS_EXPORT_PRIVATE Exception* ensureTerminationException();
    Exception* terminationException() const
    {
        ASSERT(m_terminationException);
        return m_terminationException;
    }
    bool isTerminationException(Exception* exception) const
    {
        ASSERT(exception);
        return exception == m_terminationException;
    }
    bool hasPendingTerminationException() const
    {
        return m_exception && isTerminationException(m_exception);
    }

    void throwTerminationException();
    JS_EXPORT_PRIVATE void throwTerminationExceptionIfNeeded();

    enum class EntryScopeService : uint8_t {
        // Sticky services i.e. if set, these will never be cleared.
        SamplingProfiler = 1 << 0,
        TracePoints = 1 << 1,
        Watchdog = 1 << 2,

        // Transient services i.e. these will be cleared after they are serviced once, and can be set again later.
        ClearScratchBuffers = 1 << 3,
        FirePrimitiveGigacageEnabled = 1 << 4,
        PopListeners = 1 << 5,
    };

    // FIXME rdar://161576886
    // It is evident that code can be made simpler and more efficient by combining the bits of
    // ConcurrentEntryScopeServices and VMTraps. Some of them (e.g. NeedStopTheWorld) overlap.
    // However, combining them will require some filtering so that only the right bits are
    // checked at the right place. We'll fix this in a later patch.
    enum class ConcurrentEntryScopeService : uint8_t {
        // Transient services i.e. these will be cleared after they are serviced once, and can be set again later.
        ResetTerminationRequest = 1 << 0,
        NeedStopTheWorld = 1 << 1, // FIXME rdar://161576886
    };

    bool hasAnyEntryScopeServiceRequest() { return m_entryScopeServicesRawBits || hasTimeZoneChange() || hasLanguageChange(); }
    void executeEntryScopeServicesOnEntry();
    void executeEntryScopeServicesOnExit();

    void requestEntryScopeService(EntryScopeService service)
    {
        entryScopeServices().add(service);
    }
    CONCURRENT_SAFE void requestEntryScopeService(ConcurrentEntryScopeService service)
    {
        concurrentEntryScopeServices().add(service);
    }

    enum class SchedulerOptions : uint8_t {
        HasImminentlyScheduledWork = 1 << 0,
    };
    JS_EXPORT_PRIVATE void performOpportunisticallyScheduledTasks(ApproximateTime deadline, OptionSet<SchedulerOptions>);

    Structure* cellButterflyStructure(IndexingType indexingType) { return rawImmutableButterflyStructure(indexingType).get(); }

    // Keep super frequently accessed fields top in VM.
    unsigned disallowVMEntryCount { 0 };
private:
    Exception* m_exception { nullptr };
    Exception* m_terminationException { nullptr };
    Exception* m_lastException { nullptr };
public:
    // NOTE: When throwing an exception while rolling back the call frame, this may be equal to
    // topEntryFrame.
    // FIXME: This should be a void*, because it might not point to a CallFrame.
    // https://bugs.webkit.org/show_bug.cgi?id=160441
    // The following two fields are sometimes treated as a pair in assembly code, making usages of the second one implicit.
    // To find them, look for loadpairq/storepairq of "VM::topCallFrame" in *.asm files.
    CallFrame* topCallFrame { nullptr };
    EntryFrame* topEntryFrame { nullptr };
    void* maybeReturnPC { nullptr };
    JSPIContext* topJSPIContext { nullptr };
    WriteBarrier<JSSentinel> m_fastArraySentinel;
    WriteBarrier<JSSentinel> m_fastStringSentinel;
private:

    struct EntryScopeServicesBits {
        OptionSet<EntryScopeService> m_entryScopeServices;
        OptionSet<ConcurrentEntryScopeService, ConcurrencyTag::Atomic> m_concurrentEntryScopeServices;
    };

    uint16_t m_entryScopeServicesRawBits { 0 };
    static_assert(sizeof(EntryScopeServicesBits) == sizeof(m_entryScopeServicesRawBits));

    OptionSet<EntryScopeService>& entryScopeServices()
    {
        auto& services = *std::bit_cast<EntryScopeServicesBits*>(&m_entryScopeServicesRawBits);
        return services.m_entryScopeServices;
    }
    OptionSet<ConcurrentEntryScopeService, ConcurrencyTag::Atomic>& concurrentEntryScopeServices()
    {
        auto& services = *std::bit_cast<EntryScopeServicesBits*>(&m_entryScopeServicesRawBits);
        return services.m_concurrentEntryScopeServices;
    }

public:
    bool didEnterVM { false };

private:
    bool m_isInService { false };
public:
    // See AllowLazyMaterializationOfImmutableProperties. (Declared here because it fills padding: no other field moves.)
    unsigned allowLazyMaterializationOfImmutablePropertiesCount { 0 };
private:
    RefPtr<CrossTaskToken> m_crossTaskToken;
    VMIdentifier m_identifier;
    const Ref<JSLock> m_apiLock;
    VMThreadContext m_threadContext;
    const Ref<WTF::RunLoop> m_runLoop;

    WeakRandom m_random;
    WeakRandom m_heapRandom;
    Integrity::Random m_integrityRandom;

    bool hasEntryScopeServiceRequest(EntryScopeService service)
    {
        return entryScopeServices().contains(service);
    }

    bool hasEntryScopeServiceRequest(ConcurrentEntryScopeService service)
    {
        return concurrentEntryScopeServices().contains(service);
    }

    void clearEntryScopeService(EntryScopeService service)
    {
        entryScopeServices().remove(service);
    }

    void clearEntryScopeService(ConcurrentEntryScopeService service)
    {
        concurrentEntryScopeServices().remove(service);
    }

    WriteBarrier<Structure>& rawImmutableButterflyStructure(IndexingType indexingType) LIFETIME_BOUND { return cellButterflyStructures[arrayIndexFromIndexingType(indexingType) - NumberOfIndexingShapes]; }

public:
    Heap heap;
    GCClient::Heap clientHeap;

    bool isInService() const { return m_isInService; }

    const HeapCellType& cellHeapCellType() { return heap.cellHeapCellType; }
    const JSDestructibleObjectHeapCellType& destructibleObjectHeapCellType() { return heap.destructibleObjectHeapCellType; };

#if ENABLE(JIT)
    std::unique_ptr<JITSizeStatistics> jitSizeStatistics;
#elif ENABLE(AOT)
    void* m_inPlaceOfJITSizeStatistics { nullptr };
#endif
#if ENABLE(AOT)
    using AOTState = AOT::VMState;
    AOTState& aotState() LIFETIME_BOUND { return m_aotState; }
    bool hasCompiledCode() const { return m_aotState.hasCompiledCode; }
    bool mayLockBuiltins() const { return m_aotState.mayLockBuiltins; }
    bool runsOnlyStaticCode() const { return Options::disallowNonStaticCode() && (hasCompiledCode() || !Options::disallowNonStaticCodeOnlyWithCompiledCode()); }
    static constexpr ptrdiff_t offsetOfAOTState() { return OBJECT_OFFSETOF(VM, m_aotState); }
    AOTState m_aotState;
#else
    static constexpr bool hasCompiledCode() { return false; }
    static constexpr bool mayLockBuiltins() { return false; }
    static bool runsOnlyStaticCode() { return Options::disallowNonStaticCode(); }
#endif
    ArrayStoragePolicy arrayStoragePolicy() const { return hasCompiledCode() || Options::keepDenseArraysDense() ? ArrayStoragePolicy::KeepsDenseArraysDense : ArrayStoragePolicy::UsesArrayStorageForSpeed; }
    PropertyRunTable propertyRuns;
#if ENABLE(AOT)
    bool mayHaveUncacheableTransitions() const { return m_mayHaveUncacheableTransitions; }
#else
    static constexpr bool mayHaveUncacheableTransitions() { return false; }
#endif
    void setMayHaveUncacheableTransitions() { m_mayHaveUncacheableTransitions = true; }
    bool m_mayHaveUncacheableTransitions { false };
    
    ALWAYS_INLINE CompleteSubspace& primitiveGigacageAuxiliarySpace() LIFETIME_BOUND { return heap.primitiveGigacageAuxiliarySpace; }
    ALWAYS_INLINE CompleteSubspace& auxiliarySpace() LIFETIME_BOUND { return heap.auxiliarySpace; }
    ALWAYS_INLINE CompleteSubspace& immutableButterflyAuxiliarySpace() { return heap.immutableButterflyAuxiliarySpace; }
    ALWAYS_INLINE CompleteSubspace& gigacageAuxiliarySpace(Gigacage::Kind kind) LIFETIME_BOUND { return heap.gigacageAuxiliarySpace(kind); }
    ALWAYS_INLINE CompleteSubspace& cellSpace() { return heap.cellSpace; }
    ALWAYS_INLINE CompleteSubspace& destructibleObjectSpace() { return heap.destructibleObjectSpace; }
#if ENABLE(WEBASSEMBLY)
    template<SubspaceAccess mode>
    ALWAYS_INLINE GCClient::PreciseSubspace* webAssemblyInstanceSpace() { return heap.webAssemblyInstanceSpace<mode>(); }
#endif

#define DEFINE_ISO_SUBSPACE_ACCESSOR(name, heapCellType, type) \
    ALWAYS_INLINE GCClient::IsoSubspace& name() { return clientHeap.name; }

    FOR_EACH_JSC_ISO_SUBSPACE(DEFINE_ISO_SUBSPACE_ACCESSOR)
#undef DEFINE_ISO_SUBSPACE_ACCESSOR

#define DEFINE_DYNAMIC_ISO_SUBSPACE_ACCESSOR_IMPL(name, heapCellType, type) \
    template<SubspaceAccess mode> \
    ALWAYS_INLINE GCClient::IsoSubspace* name() { return clientHeap.name<mode>(); }

#define DEFINE_DYNAMIC_ISO_SUBSPACE_ACCESSOR(name) \
    DEFINE_DYNAMIC_ISO_SUBSPACE_ACCESSOR_IMPL(name, unused, unused2)

    FOR_EACH_JSC_DYNAMIC_ISO_SUBSPACE(DEFINE_DYNAMIC_ISO_SUBSPACE_ACCESSOR_IMPL)

    ALWAYS_INLINE GCClient::IsoSubspace& codeBlockSpace() { return clientHeap.codeBlockSpace; }

    DEFINE_DYNAMIC_ISO_SUBSPACE_ACCESSOR(evalExecutableSpace)
    DEFINE_DYNAMIC_ISO_SUBSPACE_ACCESSOR(moduleProgramExecutableSpace)

#undef DEFINE_DYNAMIC_ISO_SUBSPACE_ACCESSOR_IMPL
#undef DEFINE_DYNAMIC_ISO_SUBSPACE_GETTER

    ALWAYS_INLINE GCClient::IsoSubspace& functionExecutableSpace() { return clientHeap.functionExecutableSpace; }
    ALWAYS_INLINE GCClient::IsoSubspace& programExecutableSpace() { return clientHeap.programExecutableSpace; }
    ALWAYS_INLINE GCClient::IsoSubspace& unlinkedFunctionExecutableSpace() { return clientHeap.unlinkedFunctionExecutableSpace; }

    VMType vmType;
    bool m_mightBeExecutingTaintedCode { false };
    bool m_mightHaveThirdPartyTaintedCode { false };
#if USE(BUN_JSC_ADDITIONS)
    bool m_asyncContextTrackingEnabled { false };
#endif
    ClientData* clientData { nullptr };
#if ENABLE(WEBASSEMBLY)
    Wasm::Context wasmContext;
#endif
    WriteBarrier<Structure> structureStructure;
    WriteBarrier<Structure> structureRareDataStructure;
    WriteBarrier<Structure> stringStructure;
    WriteBarrier<Structure> propertyNameEnumeratorStructure;
    WriteBarrier<Structure> getterSetterStructure;
    WriteBarrier<Structure> customGetterSetterStructure;
    WriteBarrier<Structure> domAttributeGetterSetterStructure;
    WriteBarrier<Structure> scopedArgumentsTableStructure;
    WriteBarrier<Structure> apiWrapperStructure;
    WriteBarrier<Structure> nativeExecutableStructure;
    WriteBarrier<Structure> evalExecutableStructure;
    WriteBarrier<Structure> programExecutableStructure;
    WriteBarrier<Structure> functionExecutableStructure;
#if ENABLE(WEBASSEMBLY)
    WriteBarrier<Structure> pinballCompletionStructure;
    WriteBarrier<Structure> webAssemblyCalleeGroupStructure;
    WriteBarrier<Structure> webAssemblyStreamingContextStructure;
#endif
    WriteBarrier<Structure> moduleProgramExecutableStructure;
    WriteBarrier<Structure> slimPromiseReactionStructure;
    WriteBarrier<Structure> fullPromiseReactionStructure;
    WriteBarrier<Structure> jsMicrotaskDispatcherStructure;
    WriteBarrier<Structure> moduleLoaderStructure;
    WriteBarrier<Structure> moduleRegistryEntryStructure;
    WriteBarrier<Structure> moduleLoadingContextStructure;
    WriteBarrier<Structure> moduleLoaderPayloadStructure;
    WriteBarrier<Structure> moduleGraphLoadingStateStructure;
    WriteBarrier<Structure> promiseCombinatorsContextStructure;
    WriteBarrier<Structure> promiseCombinatorsGlobalContextStructure;
    WriteBarrier<Structure> regExpStructure;
    WriteBarrier<Structure> symbolStructure;
    WriteBarrier<Structure> symbolTableStructure;
    std::array<WriteBarrier<Structure>, NumberOfCopyOnWriteIndexingModes> cellButterflyStructures;
    WriteBarrier<Structure> cellButterflyOnlyAtomStringsStructure;
    WriteBarrier<Structure> sourceCodeStructure;
    WriteBarrier<Structure> structureChainStructure;
    WriteBarrier<Structure> sparseArrayValueMapStructure;
    WriteBarrier<Structure> templateObjectDescriptorStructure;
    WriteBarrier<Structure> unlinkedFunctionExecutableStructure;
    WriteBarrier<Structure> unlinkedProgramCodeBlockStructure;
    WriteBarrier<Structure> unlinkedEvalCodeBlockStructure;
    WriteBarrier<Structure> unlinkedFunctionCodeBlockStructure;
    WriteBarrier<Structure> unlinkedModuleProgramCodeBlockStructure;
    WriteBarrier<Structure> propertyTableStructure;
    WriteBarrier<Structure> functionRareDataStructure;
    WriteBarrier<Structure> exceptionStructure;
    WriteBarrier<Structure> programCodeBlockStructure;
    WriteBarrier<Structure> moduleProgramCodeBlockStructure;
    WriteBarrier<Structure> evalCodeBlockStructure;
    WriteBarrier<Structure> functionCodeBlockStructure;
    WriteBarrier<Structure> hashMapBucketSetStructure;
    WriteBarrier<Structure> hashMapBucketMapStructure;
    WriteBarrier<Structure> bigIntStructure;

    WriteBarrier<JSPropertyNameEnumerator> m_emptyPropertyNameEnumerator;
    WriteBarrier<NativeExecutable> m_promiseResolvingFunctionResolveExecutable;
    WriteBarrier<NativeExecutable> m_promiseResolvingFunctionRejectExecutable;
    WriteBarrier<NativeExecutable> m_promiseFirstResolvingFunctionResolveExecutable;
    WriteBarrier<NativeExecutable> m_promiseFirstResolvingFunctionRejectExecutable;
    WriteBarrier<NativeExecutable> m_promiseResolvingFunctionResolveWithInternalMicrotaskExecutable;
    WriteBarrier<NativeExecutable> m_promiseResolvingFunctionRejectWithInternalMicrotaskExecutable;
    WriteBarrier<NativeExecutable> m_promiseCapabilityExecutorExecutable;
    WriteBarrier<NativeExecutable> m_promiseAllFulfillFunctionExecutable;
    WriteBarrier<NativeExecutable> m_promiseAllSlowFulfillFunctionExecutable;
    WriteBarrier<NativeExecutable> m_promiseAllSettledFulfillFunctionExecutable;
    WriteBarrier<NativeExecutable> m_promiseAllSettledRejectFunctionExecutable;
    WriteBarrier<NativeExecutable> m_promiseAllSettledSlowFulfillFunctionExecutable;
    WriteBarrier<NativeExecutable> m_promiseAllSettledSlowRejectFunctionExecutable;
    WriteBarrier<NativeExecutable> m_promiseAnyRejectFunctionExecutable;
    WriteBarrier<NativeExecutable> m_promiseAnySlowRejectFunctionExecutable;
    WriteBarrier<NativeExecutable> m_proxyRevokeExecutable;

    WriteBarrier<JSCell> m_orderedHashTableDeletedValue;
    WriteBarrier<JSCell> m_orderedHashTableSentinel;

    WriteBarrier<Structure> m_sentinelStructure;
    WriteBarrier<JSSentinel> m_fastArrayValuesSentinel;
    WriteBarrier<JSSentinel> m_fastArrayKeysSentinel;
    WriteBarrier<JSSentinel> m_fastArrayEntriesSentinel;
    WriteBarrier<JSSentinel> m_fastMapKeysSentinel;
    WriteBarrier<JSSentinel> m_fastMapValuesSentinel;
    WriteBarrier<JSSentinel> m_fastMapEntriesSentinel;
    WriteBarrier<JSSentinel> m_fastSetValuesSentinel;
    WriteBarrier<JSSentinel> m_fastSetEntriesSentinel;
    WriteBarrier<JSSentinel> m_fastAsyncGeneratorSentinel;

    WriteBarrier<JSCell> m_cachedSortScratch;
    WriteBarrier<JSCell> m_sortScratchSentinel;

    WriteBarrier<NativeExecutable> m_fastCanConstructBoundExecutable;
    WriteBarrier<NativeExecutable> m_slowCanConstructBoundExecutable;

    Weak<NativeExecutable> m_fastRemoteFunctionExecutable;
    Weak<NativeExecutable> m_slowRemoteFunctionExecutable;
    // getHostFunction() without the JIT. With it JITThunks remembers them.
    class HostFunctionExecutables;
    std::unique_ptr<HostFunctionExecutables> m_hostFunctionExecutables;
    class DetachingWatchpointSets;
    std::unique_ptr<DetachingWatchpointSets> m_detachingWatchpointSets;
    unsigned m_numberOfRealmsInitialized { 0 };

    const Ref<DeferredWorkTimer> deferredWorkTimer;

    JSCell* currentlyDestructingCallbackObject { nullptr };
    const ClassInfo* currentlyDestructingCallbackObjectClassInfo { nullptr };

    // The set must outlive this VM.
    void setExternalPrivateNameSet(const MemoryCompactLookupOnlyRobinHoodHashSet<String>& set)
    {
        ASSERT(!m_externalPrivateNameSet);
        m_externalPrivateNameSet = &set;
    }
    PrivateSymbolImpl* lookUpPrivateName(const String&) const;
    PrivateSymbolImpl* lookUpPrivateName(std::span<const Latin1Character>) const;
    PrivateSymbolImpl* lookUpPrivateName(std::span<const char16_t>) const;
    const ArgList* emptyList;
    SmallStrings smallStrings;
    NumericStrings numericStrings;
    std::unique_ptr<SimpleStats> machineCodeBytesPerBytecodeWordForBaselineJIT;
    WriteBarrier<JSString> lastCachedString;
    Ref<StringImpl> lastAtomizedIdentifierStringImpl { *StringImpl::empty() };
    Ref<AtomStringImpl> lastAtomizedIdentifierAtomStringImpl { *static_cast<AtomStringImpl*>(StringImpl::empty()) };
    KeyAtomStringCache keyAtomStringCache;
    NonLatin1SingleCharacterStringCache nonLatin1SingleCharacterStringCache;
    // Bytecode-cache decode: one lazy [class(c0)<<6|class(c1)] -> atom table for the bulk of minified identifiers, shared by every Decoder. The 64 classes are the ASCII identifier characters (Decoder::atomForInlineString).
    static constexpr unsigned cachedBytecodeTwoCharacterAtomsSize = 64 * 64;
    AtomStringImpl** ensureCachedBytecodeTwoCharacterAtoms();
    // And a direct-mapped cache for 3-character ones and the other 2-character ones (Decoder::atomForInlineString); entries hold a ref, hits verify the characters.
    static constexpr unsigned cachedBytecodeThreeCharacterAtomsLog2Size = 12;
    AtomStringImpl** ensureCachedBytecodeThreeCharacterAtoms();
    Vector<unsigned> stringSplitIndice;
    StringReplaceCache stringReplaceCache;
    HashMap<JSCellButterfly*, JSString*> immutableButterflyToStringCache;

    bool mightBeExecutingTaintedCode() const { return m_mightBeExecutingTaintedCode; }
#if USE(BUN_JSC_ADDITIONS)
    // Set once the embedder starts using JSGlobalObject::m_asyncContextData (its
    // first AsyncLocalStorage); never cleared. Until then no async context can have
    // been captured anywhere in this VM, so the capture/restore paths are skipped.
    bool isAsyncContextTrackingEnabled() const { return m_asyncContextTrackingEnabled; }
    void setAsyncContextTrackingEnabled() { m_asyncContextTrackingEnabled = true; }
#endif
    bool* addressOfMightBeExecutingTaintedCode() LIFETIME_BOUND { return &m_mightBeExecutingTaintedCode; }
    void setMightBeExecutingTaintedCode(bool value = true) { m_mightBeExecutingTaintedCode = value; }

    bool mightHaveThirdPartyTaintedCode() const { return m_mightHaveThirdPartyTaintedCode; }
    void setMightHaveThirdPartyTaintedCode() { m_mightHaveThirdPartyTaintedCode = true; }

    WriteBarrier<JSBigInt> heapBigIntConstantOne;
    WriteBarrier<JSBigInt> heapBigIntConstantZero;

    // Cached multiplicative inverse for BigInt modulo optimization.
    WriteBarrier<JSBigInt> m_cachedBigIntDivisor;
    WriteBarrier<JSBigInt> m_nextCachedBigIntDivisor;
    Vector<UCPURegister> m_bigIntCachedInverse;
    int m_bigIntDivisorCount { 0 };
    UCPURegister m_bigIntFoldFactor { 0 };

    JSCell* orderedHashTableDeletedValue()
    {
        return m_orderedHashTableDeletedValue.get();
    }

    JSCell* orderedHashTableSentinel()
    {
        return m_orderedHashTableSentinel.get();
    }
    static constexpr ptrdiff_t offsetOfOrderedHashTableDeletedValue() { return OBJECT_OFFSETOF(VM, m_orderedHashTableDeletedValue); }

    static constexpr ptrdiff_t offsetOfOrderedHashTableSentinel() { return OBJECT_OFFSETOF(VM, m_orderedHashTableSentinel); }

    Structure* sentinelStructure() { return m_sentinelStructure.get(); }
    JSSentinel* fastArrayValuesSentinel() { return m_fastArrayValuesSentinel.get(); }
    JSSentinel* fastArrayKeysSentinel() { return m_fastArrayKeysSentinel.get(); }
    JSSentinel* fastArrayEntriesSentinel() { return m_fastArrayEntriesSentinel.get(); }
    JSSentinel* fastArraySentinel() { return m_fastArraySentinel.get(); }
    JSSentinel* fastMapKeysSentinel() { return m_fastMapKeysSentinel.get(); }
    JSSentinel* fastMapValuesSentinel() { return m_fastMapValuesSentinel.get(); }
    JSSentinel* fastMapEntriesSentinel() { return m_fastMapEntriesSentinel.get(); }
    JSSentinel* fastSetValuesSentinel() { return m_fastSetValuesSentinel.get(); }
    JSSentinel* fastSetEntriesSentinel() { return m_fastSetEntriesSentinel.get(); }
    JSSentinel* fastStringSentinel() { return m_fastStringSentinel.get(); }
    JSSentinel* fastAsyncGeneratorSentinel() { return m_fastAsyncGeneratorSentinel.get(); }

    inline JSPropertyNameEnumerator* emptyPropertyNameEnumerator();

    inline NativeExecutable* promiseResolvingFunctionResolveExecutable();
    inline NativeExecutable* promiseResolvingFunctionRejectExecutable();
    inline NativeExecutable* promiseFirstResolvingFunctionResolveExecutable();
    inline NativeExecutable* promiseFirstResolvingFunctionRejectExecutable();
    inline NativeExecutable* promiseResolvingFunctionResolveWithInternalMicrotaskExecutable();
    inline NativeExecutable* promiseResolvingFunctionRejectWithInternalMicrotaskExecutable();
    inline NativeExecutable* promiseCapabilityExecutorExecutable();
    inline NativeExecutable* promiseAllFulfillFunctionExecutable();
    inline NativeExecutable* promiseAllSlowFulfillFunctionExecutable();
    inline NativeExecutable* promiseAllSettledFulfillFunctionExecutable();
    inline NativeExecutable* promiseAllSettledRejectFunctionExecutable();
    inline NativeExecutable* promiseAllSettledSlowFulfillFunctionExecutable();
    inline NativeExecutable* promiseAllSettledSlowRejectFunctionExecutable();
    inline NativeExecutable* promiseAnyRejectFunctionExecutable();
    inline NativeExecutable* promiseAnySlowRejectFunctionExecutable();
    inline NativeExecutable* proxyRevokeExecutable();

    WeakGCMap<WTF::SymbolImpl*, Symbol, PtrHash<WTF::SymbolImpl*>> symbolImplToSymbolMap;
    WeakGCMap<StringImpl*, JSString, PtrHash<StringImpl*>> atomStringToJSStringMap;
#if ENABLE(WEBASSEMBLY)
    WeakGCMap<const Wasm::RTT*, WebAssemblyGCStructure, PtrHash<const Wasm::RTT*>> wasmGCStructureMap;
#endif

    enum class DeletePropertyMode {
        // Default behaviour of deleteProperty, matching the spec.
        Default,
        // This setting causes deleteProperty to force deletion of all
        // properties including those that are non-configurable (DontDelete).
        IgnoreConfigurable
    };

    DeletePropertyMode deletePropertyMode()
    {
        return m_deletePropertyMode;
    }

    class DeletePropertyModeScope {
    public:
        DeletePropertyModeScope(VM& vm, DeletePropertyMode mode)
            : m_vm(vm)
            , m_previousMode(vm.m_deletePropertyMode)
        {
            m_vm.m_deletePropertyMode = mode;
        }

        ~DeletePropertyModeScope()
        {
            m_vm.m_deletePropertyMode = m_previousMode;
        }

    private:
        VM& m_vm;
        DeletePropertyMode m_previousMode;
    };

    static JS_EXPORT_PRIVATE bool canUseAssembler();
    static bool isInMiniMode()
    {
#if ENABLE(JIT) || !ENABLE(AOT)
        return (!Options::useJIT() && !Options::runsCompiledImage()) || Options::forceMiniVMMode();
#else
        return Options::forceMiniVMMode();
#endif
    }

    static bool useUnlinkedCodeBlockJettisoning()
    {
        return Options::useUnlinkedCodeBlockJettisoning() || isInMiniMode();
    }

    static void computeCanUseJIT();

    SourceProviderCache* addSourceProviderCache(SourceProvider*);
    void pruneUnusedSourceProviderCaches();

    typedef HashMap<RefPtr<SourceProvider>, RefPtr<SourceProviderCache>> SourceProviderCacheMap;
    SourceProviderCacheMap sourceProviderCacheMap;
#if ENABLE(JIT)
    std::unique_ptr<JITThunks> jitStubs;
    MacroAssemblerCodeRef<JITThunkPtrTag> getCTIStub(ThunkGenerator);
    MacroAssemblerCodeRef<JITThunkPtrTag> getCTIStub(CommonJITThunkID);
    std::unique_ptr<SharedJITStubSet> m_sharedJITStubs;
#elif ENABLE(AOT)
    void* m_inPlaceOfJITStubs[2] { };
#endif
#if ENABLE(FTL_JIT)
    std::unique_ptr<FTL::Thunks> ftlThunks;
#elif ENABLE(AOT)
    void* m_inPlaceOfFTLThunks { nullptr };
#endif

    NativeExecutable* getHostFunction(NativeFunction, ImplementationVisibility, NativeFunction constructor, unsigned length, const String& name);
    NativeExecutable* getHostFunction(NativeFunction, ImplementationVisibility, Intrinsic, NativeFunction constructor, const DOMJIT::Signature*, unsigned length, const String& name);

    NativeExecutable* getBoundFunction(bool isJSFunction, SourceTaintedOrigin taintedness);
    NativeExecutable* getRemoteFunction(bool isJSFunction);

    CodePtr<JSEntryPtrTag> getCTIInternalFunctionTrampolineFor(CodeSpecializationKind);
    MacroAssemblerCodeRef<JSEntryPtrTag> getCTIThrowExceptionFromCallSlowPath();
    MacroAssemblerCodeRef<JITStubRoutinePtrTag> getCTIVirtualCall(CallMode);

    static constexpr ptrdiff_t exceptionOffset()
    {
        return OBJECT_OFFSETOF(VM, m_exception);
    }

    static constexpr ptrdiff_t offsetOfTopCallFrame()
    {
        return OBJECT_OFFSETOF(VM, topCallFrame);
    }

    static constexpr ptrdiff_t callFrameForCatchOffset()
    {
        return OBJECT_OFFSETOF(VM, callFrameForCatch);
    }

    static constexpr ptrdiff_t topEntryFrameOffset()
    {
        return OBJECT_OFFSETOF(VM, topEntryFrame);
    }

    static constexpr ptrdiff_t offsetOfEncodedHostCallReturnValue()
    {
        return OBJECT_OFFSETOF(VM, encodedHostCallReturnValue);
    }

    static constexpr ptrdiff_t offsetOfHeapBarrierThreshold()
    {
        return OBJECT_OFFSETOF(VM, heap) + OBJECT_OFFSETOF(Heap, m_barrierThreshold);
    }

    static constexpr ptrdiff_t offsetOfHeapMutatorShouldBeFenced()
    {
        return OBJECT_OFFSETOF(VM, heap) + OBJECT_OFFSETOF(Heap, m_mutatorShouldBeFenced);
    }

    static constexpr ptrdiff_t offsetOfHeapConcurrentReaderCount()
    {
        return OBJECT_OFFSETOF(VM, heap) + OBJECT_OFFSETOF(Heap, m_concurrentReaderCount);
    }

    static constexpr ptrdiff_t offsetOfTraps()
    {
        return OBJECT_OFFSETOF(VM, m_threadContext) + VMThreadContext::offsetOfTraps();
    }

    static constexpr ptrdiff_t offsetOfTrapsBits()
    {
        return offsetOfTraps() + VMTraps::offsetOfTrapsBits();
    }

    static constexpr ptrdiff_t offsetOfSoftStackLimit()
    {
        return offsetOfTraps() + VMTraps::offsetOfSoftStackLimit();
    }

    ALWAYS_INLINE static VM* fromThreadContext(VMThreadContext* context)
    {
        return std::bit_cast<VM*>(std::bit_cast<uint8_t*>(context) - OBJECT_OFFSETOF(VM, m_threadContext));
    }

    ALWAYS_INLINE VMThreadContext* threadContext() { return &m_threadContext; }

    void clearLastException() { m_lastException = nullptr; }

    CallFrame** addressOfCallFrameForCatch() LIFETIME_BOUND { return &callFrameForCatch; }

    JSCell** addressOfException() { return reinterpret_cast<JSCell**>(&m_exception); }

    Exception* lastException() const { return m_lastException; }
    JSCell** addressOfLastException() { return reinterpret_cast<JSCell**>(&m_lastException); }

    // This should only be used for code that wants to check for any pending
    // exception without interfering with Throw/CatchScopes.
    Exception* exceptionForInspection() const { return m_exception; }

    void setFailNextNewCodeBlock() { m_failNextNewCodeBlock = true; }
    bool getAndClearFailNextNewCodeBlock()
    {
        bool result = m_failNextNewCodeBlock;
        m_failNextNewCodeBlock = false;
        return result;
    }
    
    void* stackPointerAtVMEntry() const { return m_stackPointerAtVMEntry; }
    void setStackPointerAtVMEntry(void*);

    size_t softReservedZoneSize() const { return m_currentSoftReservedZoneSize; }
    size_t updateSoftReservedZoneSize(size_t softReservedZoneSize);
    
    static size_t committedStackByteCount();
    inline bool ensureJSStackCapacityFor(Register* newTopOfStack);

    void* stackLimit() { return m_stackLimit; }
    ALWAYS_INLINE void* softStackLimit() const { return traps().softStackLimit(); }
    ALWAYS_INLINE void** addressOfSoftStackLimit() { return traps().addressOfSoftStackLimit(); }

    inline bool isSafeToRecurseSoft() const;
    bool isSafeToRecurse() const
    {
        return isSafeToRecurse(m_stackLimit);
    }

    void* lastStackTop() { return m_lastStackTop; }
    NODELETE void setLastStackTop(const Thread&);
    
#if ENABLE(C_LOOP)
    ALWAYS_INLINE CLoopStack& cloopStack() { return traps().cloopStack(); }
    ALWAYS_INLINE const CLoopStack& cloopStack() const { return traps().cloopStack(); }
    ALWAYS_INLINE void* cloopStackLimit() { return traps().cloopStackLimit(); }
    ALWAYS_INLINE void* currentCLoopStackPointer() const { return traps().currentCLoopStackPointer(); }
#endif

    EncodedJSValue encodedHostCallReturnValue { };
    CallFrame* newCallFrameReturnValue;
    CallFrame* callFrameForCatch { nullptr };
    void* targetMachinePCForThrow;
    void* targetMachinePCAfterCatch;
    JSOrWasmInstruction targetInterpreterPCForThrow;
    uintptr_t targetInterpreterMetadataPCForThrow;
    uint32_t targetTryDepthForThrow;

    unsigned varargsLength;
    uint32_t osrExitIndex;
    void* osrExitReturnPC;
    void* osrExitJumpDestination;
    RegExp* m_executingRegExp { nullptr };

    // The threading protocol here is as follows:
    // - You can call scratchBufferForSize from any thread.
    // - You can only set the ScratchBuffer's activeLength from the main thread.
    // - You can only write to entries in the ScratchBuffer from the main thread.
    ScratchBuffer* scratchBufferForSize(size_t size);
    void clearScratchBuffers();
    bool isScratchBuffer(void*);

    EncodedJSValue* exceptionFuzzingBuffer(size_t size)
    {
        ASSERT(Options::useExceptionFuzz());
        if (!m_exceptionFuzzBuffer)
            m_exceptionFuzzBuffer = MallocPtr<EncodedJSValue, VMMalloc>::malloc(size);
        return m_exceptionFuzzBuffer.get();
    }

    void gatherScratchBufferRoots(ConservativeRoots&) WTF_REQUIRES_SHARED_CAPABILITY(markerWithWorldStoppedRole);
    void forEachActiveScratchBuffer(const ScopedLambda<void(void* begin, void* end)>&);
#if USE(BUN_JSC_ADDITIONS)
    void forEachConservativelyScannedBuffer(const ScopedLambda<void(void* begin, void* end)>&);
#endif

    static constexpr unsigned expectedMaxActiveSideStateCount = 4;
    void pushCheckpointOSRSideState(std::unique_ptr<CheckpointOSRExitSideState>&&);
    std::unique_ptr<CheckpointOSRExitSideState> popCheckpointOSRSideState(CallFrame* expectedFrame);
    void popAllCheckpointOSRSideStateUntil(CallFrame* targetFrame);
    bool hasCheckpointOSRSideState() const { return m_checkpointSideState.size(); }
    void scanSideState(ConservativeRoots&) const WTF_REQUIRES_SHARED_CAPABILITY(markerWithWorldStoppedRole);

    Interpreter interpreter;
    VMEntryScope* entryScope { nullptr };

#if USE(BUN_JSC_ADDITIONS)
    JSObject* stringRecursionCheckFirstObject { nullptr };
    HashSet<JSObject*> stringRecursionCheckVisitedObjects;
#endif // USE(BUN_JSC_ADDITIONS)

    DateCache dateCache;

    std::unique_ptr<Profiler::Database> m_perBytecodeProfiler;
    RefPtr<TypedArrayController> m_typedArrayController;
    CrossTaskToken* crossTaskToken() const { return m_crossTaskToken.get(); }
    JS_EXPORT_PRIVATE void setCrossTaskToken(RefPtr<CrossTaskToken>&&);
    std::unique_ptr<RegExpCache> m_regExpCache;
    BumpPointerAllocator m_regExpAllocator;
    ConcurrentJSLock m_regExpAllocatorLock;

    const Ref<CompactTDZEnvironmentMap> m_compactVariableMap;

    LazyUniqueRef<VM, HasOwnPropertyCache> m_hasOwnPropertyCache;
    ALWAYS_INLINE HasOwnPropertyCache* hasOwnPropertyCache() { return m_hasOwnPropertyCache.getIfExists(); }
    HasOwnPropertyCache& ensureHasOwnPropertyCache() { return m_hasOwnPropertyCache.get(*this); }

    LazyUniqueRef<VM, MegamorphicCache> m_megamorphicCache;
    ALWAYS_INLINE MegamorphicCache* megamorphicCache() { return m_megamorphicCache.getIfExists(); }
    MegamorphicCache& ensureMegamorphicCache() { return m_megamorphicCache.get(*this); }

    LazyUniqueRef<VM, StringSplitCache> m_stringSplitCache;
    ALWAYS_INLINE StringSplitCache* stringSplitCache() { return m_stringSplitCache.getIfExists(); }
    StringSplitCache& ensureStringSplitCache() { return m_stringSplitCache.get(*this); }

    const std::unique_ptr<JSONCache> m_jsonCache;
    bool m_usesJSONCache { false };
    ALWAYS_INLINE JSONCache* jsonCacheIfUsed() { return m_usesJSONCache ? m_jsonCache.get() : nullptr; }
    JSONCache& jsonCache() LIFETIME_BOUND
    {
        m_usesJSONCache = true;
        return *m_jsonCache;
    }

    const UniqueRef<MicrotaskCallCache> m_syncResumeCallCache;
    MicrotaskCallCache& syncResumeCallCache() LIFETIME_BOUND { return m_syncResumeCallCache.get(); }
    void clearMicrotaskCallCaches();

    enum class StructureChainIntegrityEvent : uint8_t {
        Add,
        Remove,
        Change,
        Prototype,
    };
    JS_EXPORT_PRIVATE void invalidateStructureChainIntegrity(StructureChainIntegrityEvent, JSObject* changed, UniquedStringImpl* uid = nullptr);
    void invalidateStructureChainIntegrity(StructureChainIntegrityEvent, JSObject* changed, std::span<UniquedStringImpl* const> uids);

#if ENABLE(REGEXP_TRACING)
    using RTTraceList = ListHashSet<RegExp*>;
    RTTraceList m_rtTraceList;
    void addRegExpToTrace(RegExp*);
    JS_EXPORT_PRIVATE void dumpRegExpTrace();
#endif

    bool hasTimeZoneChange() { return dateCache.hasTimeZoneChange(); }
    JS_EXPORT_PRIVATE bool hasLanguageChange();

    RegExpCache* regExpCache() LIFETIME_BOUND { return m_regExpCache.get(); }

    bool isCollectorBusyOnCurrentThread() { return heap.currentThreadIsDoingGCWork(); }

#if ENABLE(GC_VALIDATION)
    bool isInitializingObject() const;
    const ClassInfo* initializingObjectClass() const;
    void setInitializingObjectClass(const ClassInfo*);
#endif

    JS_EXPORT_PRIVATE bool currentThreadIsHoldingAPILock() const;

    JS_EXPORT_PRIVATE JSLock& apiLock();
    CodeCache* codeCache() LIFETIME_BOUND { return m_codeCache.get(); }
    PersistentBytecodePayloads& persistentBytecodePayloads();
    PersistentBytecodePayloads* persistentBytecodePayloadsIfExists() { return m_persistentBytecodePayloads.get(); }

#if USE(BUN_JSC_ADDITIONS)
    // While anybody asks, deleteAllCode(), shrinkFootprintNow() and whoever else goes through
    // Heap::deleteAllUnlinkedCodeBlocks or ScriptExecutable::clearCode leave unlinked code where it is: executables
    // keep their code blocks, code decoded from a bytecode cache is not returned to it, a program or module keeps its
    // top-level code, and the code cache is not emptied. Linked code is dropped as ever. (Not covered, and not needed:
    // the code cache evicts by size and age, and a collection drops aged code that nothing roots.)
    // Who asks: a BytecodeLinkEncoder, which writes a function's record long after its module was added from what the
    // executable holds then, so that an emptied executable would silently leave the payload without the body; and a
    // run that records what it decodes (PersistentBytecodePayloads::enableOrderRecording). Neither is a program's
    // steady state.
    // deleteAllCodeToGenerateItAgain() is not held back: see there.
    void keepUnlinkedCode() { ++m_unlinkedCodeKeepers; }
    void stopKeepingUnlinkedCode()
    {
        RELEASE_ASSERT(m_unlinkedCodeKeepers);
        --m_unlinkedCodeKeepers;
    }
    // A run that records keeps it until its recording is taken, which any thread may do (BytecodeOrderRecorder::take).
    void keepUnlinkedCodeUntil(const std::atomic<bool>& isOver) { m_unlinkedCodeIsKeptUntil = &isOver; }
    bool keepsUnlinkedCode() const
    {
        bool isKept = m_unlinkedCodeKeepers || (m_unlinkedCodeIsKeptUntil && !m_unlinkedCodeIsKeptUntil->load());
        return isKept && !m_isDeletingAllCodeToGenerateItAgain;
    }
#else
    bool keepsUnlinkedCode() const { return false; }
#endif

    // See LazyCallLinkInfo.
    CallSiteData* neverExecutedCallSiteData() { return m_neverExecutedCallSiteData; }
    CallSiteData* executedOnceCallSiteData() { return m_executedOnceCallSiteData; }
    CallSiteData* notExecutedTailCallSiteData() { return m_notExecutedTailCallSiteData; }
    IntlCache& intlCache() { return *m_intlCache; }
#if USE(BUN_JSC_ADDITIONS)
    // Clears both dateCache and intlCache; callable without including IntlCache.h
    // (which transitively includes ICU headers that Bun's C++ cannot see on macOS).
    JS_EXPORT_PRIVATE void clearForTimeZoneChange();
#endif

    JS_EXPORT_PRIVATE void whenIdle(Function<void()>&&);

    // While > 1, LLInt->Baseline and Baseline->DFG compile thresholds behave as if multiplied by this.
    // Mutator-only (tier-up slow paths). Set from Options::startupJITDeferralScale or by the embedder.
    double startupJITDeferralScale() const { return m_startupJITDeferralScale; }
    JS_EXPORT_PRIVATE void setStartupJITDeferralScale(double); // <= 1 ends the window

    JS_EXPORT_PRIVATE void deleteAllCode(DeleteAllCodeEffort);
    // For code that has to be generated differently from now on (a debugger attached, a profiler turned on):
    // functions that kept their unlinked code would go on running without the hooks, so keepsUnlinkedCode() does not
    // hold this back. A recording made across it is less exact (code is decoded again); a link has no debugger.
    JS_EXPORT_PRIVATE void deleteAllCodeToGenerateItAgain(DeleteAllCodeEffort);
    JS_EXPORT_PRIVATE void deleteAllLinkedCode(DeleteAllCodeEffort);
    void deleteAllRegExpCode();

    enum class ShrinkFootprint : uint8_t {
        // Only let go of what is cheap to get back: linked code, code that a persistent bytecode cache can hand back,
        // RegExp code and caches. Code that would have to be parsed again (including the builtins') stays.
        KeepCodeThatNeedsParsing = 1 << 0,
        // The caller schedules the full collection that frees what this let go of.
        LeaveCollectionToCaller = 1 << 1,
        // KeepCodeThatNeedsParsing, and more: linked code (which ages out on its own once it stops running) and RegExp
        // code stay, and so does the unlinked code of every function that still has linked code. Only functions that
        // have not run for a while lose anything, and only what a cache hands back. For an embedder that cannot be sure
        // the program is at rest.
        KeepCodeInUse = 1 << 2,
    };
    // Right now, or not at all (false: nothing was done) if JS is on the stack or the caller is inside the collector.
    // With KeepCodeThatNeedsParsing or KeepCodeInUse this blocks until a collection that is under way has finished;
    // without flags (all code goes, as in deleteAllCode, and is parsed or decoded again when next needed) it does not
    // wait and returns false instead. A code cache entry for code decoded from a persistent payload goes in every mode:
    // a later lookup by a SourceProvider that has the payload decodes it again, one that only has equal source text parses.
    // lastException() is cleared in every mode.
    JS_EXPORT_PRIVATE bool shrinkFootprintNow(OptionSet<ShrinkFootprint> = { });
    // As soon as no JS is on the stack.
    JS_EXPORT_PRIVATE void shrinkFootprintWhenIdle(OptionSet<ShrinkFootprint> = { });

    // How often JS was entered from outside (not from JS): unchanged between two looks means none ran in between.
    unsigned entryCountFromOutside() const { return m_entryCountFromOutside; }
    void didEnterFromOutside() { ++m_entryCountFromOutside; }

    WatchpointSet* ensureWatchpointSetForImpureProperty(UniquedStringImpl*);

    // For a typed array without an ArrayBuffer. The set fires when an ArrayBuffer that it has got since is detached.
    WatchpointSet& ensureDetachingWatchpointSet(JSArrayBufferView*);
    void didDetach(JSArrayBufferView*);
    
    JS_EXPORT_PRIVATE void addImpureProperty(UniquedStringImpl*);
    
    InlineWatchpointSet& primitiveGigacageEnabled() LIFETIME_BOUND { return m_primitiveGigacageEnabled; }

    BuiltinExecutables* builtinExecutables() LIFETIME_BOUND { return m_builtinExecutables.get(); }

    bool enableTypeProfiler();
    bool disableTypeProfiler();
    TypeProfilerLog* typeProfilerLog() LIFETIME_BOUND { return m_typeProfilerLog.get(); }
    TypeProfiler* typeProfiler() LIFETIME_BOUND { return m_typeProfiler.get(); }
    JS_EXPORT_PRIVATE void dumpTypeProfilerData();

    FunctionHasExecutedCache* functionHasExecutedCache() LIFETIME_BOUND { return &m_functionHasExecutedCache; }

    ControlFlowProfiler* controlFlowProfiler() LIFETIME_BOUND { return m_controlFlowProfiler.get(); }
    bool enableControlFlowProfiler();
    bool disableControlFlowProfiler();

#if USE(BUN_JSC_ADDITIONS)
    JS_EXPORT_PRIVATE void queueMicrotask(QueuedTask&&);
#endif
    class JS_EXPORT_PRIVATE DrainMicrotaskDelayScope {
    public:
        explicit DrainMicrotaskDelayScope(VM&);
        ~DrainMicrotaskDelayScope();

        DrainMicrotaskDelayScope(DrainMicrotaskDelayScope&&) = default;
        DrainMicrotaskDelayScope& operator=(DrainMicrotaskDelayScope&&);
        DrainMicrotaskDelayScope(const DrainMicrotaskDelayScope&);
        DrainMicrotaskDelayScope& operator=(const DrainMicrotaskDelayScope&);

    private:
        NODELETE void increment();
        void decrement();

        RefPtr<VM> m_vm;
    };

    MicrotaskQueue& defaultMicrotaskQueue();

    DrainMicrotaskDelayScope drainMicrotaskDelayScope() { return DrainMicrotaskDelayScope { *this }; }

    JS_EXPORT_PRIVATE void drainMicrotasks();
#if USE(BUN_JSC_ADDITIONS)
    void drainMicrotasksForGlobalObject(JSGlobalObject* globalObject);
#endif
    void setMicrotaskTickCallback(WTF::Function<void(VM&)>&& func)
    {
        m_microtaskTickCallback = WTF::move(func);
#if USE(BUN_JSC_ADDITIONS)
        updateHostObservesMicrotaskBoundaries();
#endif
    }
    CONCURRENT_SAFE void requestMicrotaskTickCallback() { m_isMicrotaskTickCallbackRequested.store(true, std::memory_order_release); }
    bool isMicrotaskTickCallbackRequested() const { return m_isMicrotaskTickCallbackRequested.load(std::memory_order_relaxed); }
#if USE(BUN_JSC_ADDITIONS)
    JS_EXPORT_PRIVATE void updateHostObservesMicrotaskBoundaries();
    bool hostObservesMicrotaskBoundaries() const { return m_hostObservesMicrotaskBoundaries; }
#endif
    void callMicrotaskTickCallback()
    {
        if (!m_isMicrotaskTickCallbackRequested.exchange(false, std::memory_order_acquire))
            return;
        if (m_microtaskTickCallback)
            m_microtaskTickCallback(*this);
    }
    void finalizeSynchronousJSExecution()
    {
        ASSERT(currentThreadIsHoldingAPILock());
        m_currentWeakRefVersion++;
        setMightBeExecutingTaintedCode(false);
    }
    
    uintptr_t currentWeakRefVersion() const { return m_currentWeakRefVersion; }

    void setGlobalConstRedeclarationShouldThrow(bool globalConstRedeclarationThrow) { m_globalConstRedeclarationShouldThrow = globalConstRedeclarationThrow; }
    ALWAYS_INLINE bool globalConstRedeclarationShouldThrow() const { return m_globalConstRedeclarationShouldThrow; }

    void setAllowRedeclaringSymbols(bool allowRedeclaringSymbols) { m_allowRedeclaringSymbols = allowRedeclaringSymbols; }
    ALWAYS_INLINE bool allowRedeclaringSymbols() const { return m_allowRedeclaringSymbols; }

    void setShouldBuildPCToCodeOriginMapping() { m_shouldBuildPCToCodeOriginMapping = true; }
    bool shouldBuilderPCToCodeOriginMapping() const { return m_shouldBuildPCToCodeOriginMapping; }

    BytecodeIntrinsicRegistry& bytecodeIntrinsicRegistry()
    {
        if (!m_bytecodeIntrinsicRegistry) [[unlikely]]
            createBytecodeIntrinsicRegistry();
        return *m_bytecodeIntrinsicRegistry;
    }
    bool hasBytecodeIntrinsicRegistry() const { return !!m_bytecodeIntrinsicRegistry; }
    
    ShadowChicken* shadowChicken() { return m_shadowChicken.getIfExists(); }
    ShadowChicken& ensureShadowChicken() { return m_shadowChicken.get(*this); }
    
#if USE(BUN_JSC_ADDITIONS)
    const StackTraceAppenderFunction& onAppendStackTrace() const { return m_onAppendStackTrace; }
    StackTraceAppenderFunction& onAppendStackTrace() { return m_onAppendStackTrace; }
    
    const ErrorInfoFunction& onComputeErrorInfo() const { return m_onComputeErrorInfo; }
    ErrorInfoFunction& onComputeErrorInfo() { return m_onComputeErrorInfo; }
    
    const ErrorInfoFunctionJSValue& onComputeErrorInfoJSValue() const { return m_onComputeErrorInfoJSValue; }
    ErrorInfoFunctionJSValue& onComputeErrorInfoJSValue() { return m_onComputeErrorInfoJSValue; }
    
    const WTF::Function<void(VM&, SourceProvider*, LineColumn&, String&)>& computeLineColumnWithSourcemap() const { return m_computeLineColumnWithSourcemap; }
    WTF::Function<void(VM&, SourceProvider*, LineColumn&, String&)>& computeLineColumnWithSourcemap() { return m_computeLineColumnWithSourcemap; }

    void setOnAppendStackTrace(StackTraceAppenderFunction&& function) { m_onAppendStackTrace = WTF::move(function); }
    void setOnComputeErrorInfo(ErrorInfoFunction&& function) { m_onComputeErrorInfo = WTF::move(function); }
    void setOnComputeErrorInfoJSValue(ErrorInfoFunctionJSValue&& function) { m_onComputeErrorInfoJSValue = WTF::move(function); }
    void setComputeLineColumnWithSourcemap(WTF::Function<void(VM&, SourceProvider*, LineColumn&, String&)>&& function) { m_computeLineColumnWithSourcemap = WTF::move(function); }
#endif
    
    template<typename Func>
    void logEvent(CodeBlock*, const char* summary, NOESCAPE const Func&);

    inline std::optional<RefPtr<Thread>> ownerThread() const; // Defined in VMInlines.h
    inline std::optional<uint64_t> ownerThreadUID() const; // Defined in VMInlines.h

    ALWAYS_INLINE VMTraps& traps() LIFETIME_BOUND { return m_threadContext.traps(); }
    ALWAYS_INLINE const VMTraps& traps() const LIFETIME_BOUND { return m_threadContext.traps(); }

    JS_EXPORT_PRIVATE bool hasExceptionsAfterHandlingTraps();

    CONCURRENT_SAFE void notifyNeedDebuggerBreak() { traps().fireTrap(VMTraps::NeedDebuggerBreak); }
    CONCURRENT_SAFE void notifyNeedShellTimeoutCheck() { traps().fireTrap(VMTraps::NeedShellTimeoutCheck); }
    CONCURRENT_SAFE void notifyNeedTermination() { traps().fireTrap(VMTraps::NeedTermination); }
    CONCURRENT_SAFE void notifyNeedWatchdogCheck() { traps().fireTrap(VMTraps::NeedWatchdogCheck); }

    // An embedder's wall-clock time limit on one bounded call: notifyNeedTermination() is called from a timer
    // thread once `deadline` passes unless the returned TerminationDeadline is cancelled first (dropping it does
    // not cancel it). See TerminationDeadline.h. API lock held; not for VMs that forbidExecutionOnTermination().
    [[nodiscard]] JS_EXPORT_PRIVATE Ref<TerminationDeadline> addTerminationDeadline(MonotonicTime deadline);

    // A termination has been requested and not yet withdrawn, in whichever form it has reached: the unhandled
    // NeedTermination trap, the termination-request flag, or the TerminationException as the pending exception.
    bool hasPendingTermination() const { return traps().needHandling(VMTraps::NeedTermination) || hasTerminationRequest() || hasPendingTerminationException(); }

    // Withdraws whatever termination is pending on this VM (see hasPendingTermination()) — the counterpart of
    // notifyNeedTermination() for a time-limited scope that has ended: what ran under the request stays cut short,
    // what runs next is unaffected. It cannot tell requests apart: if another party's request may be pending too
    // (a worker being stopped), the caller checks that first or requests again. Does not undo executionForbidden().
    // API lock held, not inside a DeferTermination scope. Returns whether anything was pending.
    JS_EXPORT_PRIVATE bool cancelTermination();

    CONCURRENT_SAFE void requestStop()
    {
        requestEntryScopeService(ConcurrentEntryScopeService::NeedStopTheWorld); // FIXME rdar://161576886
        traps().fireTrap(VMTraps::NeedStopTheWorld);
    }
    CONCURRENT_SAFE void cancelStop()
    {
        traps().clearTrap(VMTraps::NeedStopTheWorld);
        clearEntryScopeService(ConcurrentEntryScopeService::NeedStopTheWorld); // FIXME rdar://161576886
    }

    void promiseRejected(JSPromise*);

#if ENABLE(EXCEPTION_SCOPE_VERIFICATION)
    StackTrace* nativeStackTraceOfLastThrow() const LIFETIME_BOUND { return m_nativeStackTraceOfLastThrow.get(); }
    Thread* throwingThread() const { return m_throwingThread.get(); }
    bool needExceptionCheck() const { return m_needExceptionCheck; }
#endif

    WTF::RunLoop& runLoop() const LIFETIME_BOUND { return m_runLoop; }

    NODELETE static void setCrashOnVMCreation(bool);

    void addLoopHintExecutionCounter(const JSInstruction*);
    uintptr_t* getLoopHintExecutionCounter(const JSInstruction*);
    void removeLoopHintExecutionCounter(const JSInstruction*);

    ALWAYS_INLINE void writeBarrier(const JSCell* from) { heap.writeBarrier(from); }
    ALWAYS_INLINE void writeBarrier(const JSCell* from, JSValue to) { heap.writeBarrier(from, to); }
    ALWAYS_INLINE void writeBarrier(const JSCell* from, JSCell* to) { heap.writeBarrier(from, to); }
    ALWAYS_INLINE void writeBarrierSlowPath(const JSCell* from) { heap.writeBarrierSlowPath(from); }

    ALWAYS_INLINE void mutatorFence() { heap.mutatorFence(); }

#if ENABLE(DFG_DOES_GC_VALIDATION)
    DoesGCCheck* addressOfDoesGC() LIFETIME_BOUND { return &m_doesGC; }
    void setDoesGCExpectation(bool expectDoesGC, unsigned nodeIndex, unsigned nodeOp) { m_doesGC.set(expectDoesGC, nodeIndex, nodeOp); }
    void setDoesGCExpectation(bool expectDoesGC, DoesGCCheck::Special special) { m_doesGC.set(expectDoesGC, special); }
    void verifyCanGC() { m_doesGC.verifyCanGC(*this); }
#else
    DoesGCCheck* addressOfDoesGC() { UNREACHABLE_FOR_PLATFORM(); return nullptr; }
    void setDoesGCExpectation(bool, unsigned, unsigned) { }
    void setDoesGCExpectation(bool, DoesGCCheck::Special) { }
    void verifyCanGC() { }
#endif

    void beginMarking();
    void reconcileWeakReferencesAtGCEnd();
    DECLARE_VISIT_AGGREGATE;

    NODELETE void addDebugger(Debugger&);
    NODELETE void removeDebugger(Debugger&);
    template<typename Func>
    void forEachDebugger(NOESCAPE const Func&);

    void changeNumberOfActiveJITPlans(int64_t value)
    {
        m_numberOfActiveJITPlans.fetch_add(value, std::memory_order_relaxed);
    }

    int64_t numberOfActiveJITPlans() const { return m_numberOfActiveJITPlans.load(std::memory_order_relaxed); }

    void changeNumberOfReadyJITPlans(int64_t value)
    {
        int64_t previous = m_numberOfReadyJITPlans.fetch_add(value, std::memory_order_relaxed);
        ASSERT_UNUSED(previous, previous + value >= 0);
    }

    int64_t numberOfReadyJITPlans() const { return m_numberOfReadyJITPlans.load(std::memory_order_relaxed); }

    NODELETE Ref<Waiter> syncWaiter();

    void notifyDebuggerHookInjected() { m_isDebuggerHookInjected = true; }
    bool isDebuggerHookInjected() const { return m_isDebuggerHookInjected; }
    int64_t incrementModuleAsyncEvaluationCount() { return m_moduleAsyncEvaluationCount++; }

#if ENABLE(WEBASSEMBLY_DEBUGGER)
    Wasm::DebugState* debugStateIfExists() { return m_debugState.get(); }
    NODELETE JS_EXPORT_PRIVATE Wasm::DebugState* debugState();
#endif

private:
    VM(VMType, HeapType, WTF::RunLoop* = nullptr, bool* success = nullptr);
    static VM*& sharedInstanceInternal();
    void createNativeThunk();

    JSPropertyNameEnumerator* emptyPropertyNameEnumeratorSlow();
    NativeExecutable* promiseResolvingFunctionResolveExecutableSlow();
    NativeExecutable* promiseResolvingFunctionRejectExecutableSlow();
    NativeExecutable* promiseFirstResolvingFunctionResolveExecutableSlow();
    NativeExecutable* promiseFirstResolvingFunctionRejectExecutableSlow();
    NativeExecutable* promiseResolvingFunctionResolveWithInternalMicrotaskExecutableSlow();
    NativeExecutable* promiseResolvingFunctionRejectWithInternalMicrotaskExecutableSlow();
    NativeExecutable* promiseCapabilityExecutorExecutableSlow();
    NativeExecutable* promiseAllFulfillFunctionExecutableSlow();
    NativeExecutable* promiseAllSlowFulfillFunctionExecutableSlow();
    NativeExecutable* promiseAllSettledFulfillFunctionExecutableSlow();
    NativeExecutable* promiseAllSettledRejectFunctionExecutableSlow();
    NativeExecutable* promiseAllSettledSlowFulfillFunctionExecutableSlow();
    NativeExecutable* promiseAllSettledSlowRejectFunctionExecutableSlow();
    NativeExecutable* promiseAnyRejectFunctionExecutableSlow();
    NativeExecutable* promiseAnySlowRejectFunctionExecutableSlow();
    NativeExecutable* proxyRevokeExecutableSlow();

    void updateStackLimits();

    bool isSafeToRecurse(void* stackLimit) const
    {
        void* curr = currentStackPointer();
        return curr >= stackLimit;
    }

    Exception* exception() const
    {
#if ENABLE(EXCEPTION_SCOPE_VERIFICATION)
        m_needExceptionCheck = false;
#endif
        return m_exception;
    }

    void clearException()
    {
#if ENABLE(EXCEPTION_SCOPE_VERIFICATION)
        m_needExceptionCheck = false;
        clearNativeStackTraceOfLastThrow();
        m_throwingThread = nullptr;
#endif
        m_exception = nullptr;
        traps().clearTrap(VMTraps::NeedExceptionHandling);
    }

    JS_EXPORT_PRIVATE void setException(Exception*);

    JS_EXPORT_PRIVATE Exception* throwException(JSGlobalObject*, Exception*);
    JS_EXPORT_PRIVATE Exception* throwException(JSGlobalObject*, JSValue);
    JS_EXPORT_PRIVATE Exception* throwException(JSGlobalObject*, JSObject*);

#if ENABLE(EXCEPTION_SCOPE_VERIFICATION)
    void verifyExceptionCheckNeedIsSatisfied(unsigned depth, ExceptionEventLocation&);
    JS_EXPORT_PRIVATE void clearNativeStackTraceOfLastThrow();
#endif
    
    static void primitiveGigacageDisabledCallback(void*);
    void primitiveGigacageDisabled();

    void callPromiseRejectionCallback(Strong<JSPromise>&);
    void didExhaustMicrotaskQueue();

#if ENABLE(GC_VALIDATION)
    const ClassInfo* m_initializingObjectClass { nullptr };
#endif

    void* m_stackPointerAtVMEntry { nullptr };
    size_t m_currentSoftReservedZoneSize;
    void* m_stackLimit { nullptr };
    void* m_lastStackTop { nullptr };

#if ENABLE(EXCEPTION_SCOPE_VERIFICATION)
    ExceptionScope* m_topExceptionScope { nullptr };
    ExceptionEventLocation m_simulatedThrowPointLocation;
    unsigned m_simulatedThrowPointRecursionDepth { 0 };
    mutable bool m_needExceptionCheck { false };
    std::unique_ptr<StackTrace> m_nativeStackTraceOfLastThrow;
    std::unique_ptr<StackTrace> m_nativeStackTraceOfLastSimulatedThrow;
    RefPtr<Thread> m_throwingThread;
#endif

public:
    SentinelLinkedList<MicrotaskQueue, BasicRawSentinelNode<MicrotaskQueue>> m_microtaskQueues;
private:
    bool m_failNextNewCodeBlock { false };
    bool m_globalConstRedeclarationShouldThrow { true };
    bool m_allowRedeclaringSymbols { false };
    bool m_shouldBuildPCToCodeOriginMapping { false };
    DeletePropertyMode m_deletePropertyMode { DeletePropertyMode::Default };
    HeapAnalyzer* m_activeHeapAnalyzer { nullptr };
    std::unique_ptr<CodeCache> m_codeCache;
    std::unique_ptr<PersistentBytecodePayloads> m_persistentBytecodePayloads;
#if USE(BUN_JSC_ADDITIONS)
    unsigned m_unlinkedCodeKeepers { 0 }; // the VM's thread only
    const std::atomic<bool>* m_unlinkedCodeIsKeptUntil { nullptr }; // a BytecodeOrderRecorder's, which the process keeps for good
#endif
    bool m_isDeletingAllCodeToGenerateItAgain { false };
    CallSiteData* m_neverExecutedCallSiteData { nullptr };
    CallSiteData* m_executedOnceCallSiteData { nullptr };
    CallSiteData* m_notExecutedTailCallSiteData { nullptr };
    unsigned m_entryCountFromOutside { 0 };
    std::unique_ptr<std::array<AtomStringImpl*, cachedBytecodeTwoCharacterAtomsSize>> m_cachedBytecodeTwoCharacterAtoms;
    std::unique_ptr<std::array<AtomStringImpl*, 1u << cachedBytecodeThreeCharacterAtomsLog2Size>> m_cachedBytecodeThreeCharacterAtoms;
    std::unique_ptr<IntlCache> m_intlCache;
    std::unique_ptr<BuiltinExecutables> m_builtinExecutables;
    HashMap<RefPtr<UniquedStringImpl>, RefPtr<WatchpointSet>> m_impurePropertyWatchpointSets;
    std::unique_ptr<TypeProfiler> m_typeProfiler;
    std::unique_ptr<TypeProfilerLog> m_typeProfilerLog;
    unsigned m_typeProfilerEnabledCount { 0 };
    Lock m_scratchBufferLock;
    Vector<ScratchBuffer*> m_scratchBuffers;
    size_t m_sizeOfLastScratchBuffer { 0 };
    Vector<std::unique_ptr<CheckpointOSRExitSideState>, expectedMaxActiveSideStateCount> m_checkpointSideState;
    InlineWatchpointSet m_primitiveGigacageEnabled { IsWatched };
    FunctionHasExecutedCache m_functionHasExecutedCache;
    std::unique_ptr<ControlFlowProfiler> m_controlFlowProfiler;
    unsigned m_controlFlowProfilerEnabledCount { 0 };
    MallocPtr<EncodedJSValue, VMMalloc> m_exceptionFuzzBuffer;
    LazyRef<VM, Watchdog> m_watchdog;
    RefPtr<TerminationDeadlineSet> m_terminationDeadlines;
    LazyUniqueRef<VM, HeapProfiler> m_heapProfiler;
    LazyUniqueRef<VM, AdaptiveStringSearcherTables> m_stringSearcherTables;
#if ENABLE(SAMPLING_PROFILER)
    const RefPtr<SamplingProfiler> m_samplingProfiler;
#endif
    std::unique_ptr<FuzzerAgent> m_fuzzerAgent;
    LazyUniqueRef<VM, ShadowChicken> m_shadowChicken;
    void createBytecodeIntrinsicRegistry();
    std::unique_ptr<BytecodeIntrinsicRegistry> m_bytecodeIntrinsicRegistry;
    uint64_t m_drainMicrotaskDelayScopeCount { 0 };
    uint64_t m_recentLatin1JSONStringifyLengths { 0 };
    uint64_t m_recentUTF16JSONStringifyLengths { 0 };

    // FIXME: We should remove handled promises from this list at GC flip. <https://webkit.org/b/201005>
    Vector<Strong<JSPromise>> m_aboutToBeNotifiedRejectedPromises;

    WTF::Function<void(VM&)> m_microtaskTickCallback;
    std::atomic<bool> m_isMicrotaskTickCallbackRequested { false };
#if USE(BUN_JSC_ADDITIONS)
    bool m_hostObservesMicrotaskBoundaries { false };
    ErrorInfoFunction m_onComputeErrorInfo;
    ErrorInfoFunctionJSValue m_onComputeErrorInfoJSValue;
    StackTraceAppenderFunction m_onAppendStackTrace;
    WTF::Function<void(VM&, SourceProvider*, LineColumn&, String&)> m_computeLineColumnWithSourcemap;
    HashCountedSet<JSArrayBufferView*> m_pinnedViewsWithoutArrayBuffer;
#endif
    uintptr_t m_currentWeakRefVersion { 0 };

    int64_t m_moduleAsyncEvaluationCount { 0 };

#if USE(BUN_JSC_ADDITIONS)
public:
    struct SynchronousModuleTask {
        InternalMicrotask task;
        uint8_t payload;
        JSValue arg0;
        JSValue arg1;
        JSValue arg2;
        JSValue arg3 { };
    };
    // While non-null, internal-microtask reactions for already-settled promises
    // are appended here instead of the global microtask queue.
    // JSModuleLoader::loadModuleSync points this at a stack-allocated frame and
    // drains it in a loop so require(esm) can load+link+evaluate without
    // yielding to user microtasks and without the O(module-count) C++ recursion
    // that direct re-entry into runInternalMicrotask would cause.
    //
    // The Vector's heap buffer is NOT covered by conservative stack scanning,
    // so VM::visitAggregateImpl walks the full prev-linked chain and marks
    // every queued JSValue. The chain exists because module evaluation can
    // re-enter loadModuleSync (require(esm) inside an evaluated module).
    struct SynchronousModuleQueue {
        Vector<SynchronousModuleTask> tasks;
        SynchronousModuleQueue* prev { nullptr };
    };
    SynchronousModuleQueue* m_synchronousModuleQueue { nullptr };
#if ENABLE(AOT)
    // While the innermost queue is this one, reactions go to the normal microtask queue. It stays in the chain so that the collector still visits it.
    SynchronousModuleQueue* m_suspendedSynchronousModuleQueue { nullptr };
#endif
    // The queue that reactions are diverted to.
    SynchronousModuleQueue* synchronousModuleQueue() const
    {
        if (!m_synchronousModuleQueue) [[likely]]
            return nullptr;
#if ENABLE(AOT)
        if (m_synchronousModuleQueue == m_suspendedSynchronousModuleQueue) [[unlikely]]
            return nullptr;
#endif
        return m_synchronousModuleQueue;
    }

    class SynchronousModuleQueueScope {
        WTF_MAKE_NONCOPYABLE(SynchronousModuleQueueScope);
    public:
        JS_EXPORT_PRIVATE explicit SynchronousModuleQueueScope(VM&);
        JS_EXPORT_PRIVATE ~SynchronousModuleQueueScope();

    private:
        VM& m_vm;
        SynchronousModuleQueue m_queue;
    };
private:
#endif

    double m_startupJITDeferralScale { 1 };

    bool m_hasSideData { false };
    bool m_hasTerminationRequest { false };
    bool m_executionForbidden { false };
    bool m_executionForbiddenOnTermination { false };
    bool m_isDebuggerHookInjected { false };

#if ENABLE(WEBASSEMBLY_DEBUGGER)
    std::unique_ptr<Wasm::DebugState> m_debugState;
#endif

    Lock m_loopHintExecutionCountLock;
    HashMap<const JSInstruction*, std::pair<unsigned, std::unique_ptr<uintptr_t>>> m_loopHintExecutionCounts;

    const Ref<MicrotaskQueue> m_defaultMicrotaskQueue;
    const Ref<Waiter> m_syncWaiter;

    std::atomic<int64_t> m_numberOfActiveJITPlans { 0 };
    std::atomic<int64_t> m_numberOfReadyJITPlans { 0 };

    Vector<Function<void()>> m_didPopListeners;

    uint64_t m_outermostEntryCount { 0 };

#if ENABLE(DFG_DOES_GC_VALIDATION)
    DoesGCCheck m_doesGC;
#endif

    DoublyLinkedList<Debugger> m_debuggers;
    const MemoryCompactLookupOnlyRobinHoodHashSet<String>* m_externalPrivateNameSet { nullptr };

    friend class Heap;
    friend class ExceptionScope; // Friend for exception checking purpose only.
    friend class TopExceptionScope; // Friend for exception checking purpose only.
    friend class ThrowScope; // Friend for exception checking purpose only.
    friend class JSDollarVMHelper;
    friend class LLIntOffsetsExtractor;
    friend class TerminationDeadline;
    friend class SuspendExceptionScope;
#if USE(BUN_JSC_ADDITIONS)
    friend class FFI::CallbackEntryScope;
    friend class JSArrayBufferView;
#endif
    friend class VMTraps;
    friend class VMEntryScope;
};

static_assert(OBJECT_OFFSETOF(VM, topEntryFrame) == OBJECT_OFFSETOF(VM, topCallFrame) + sizeof(void*), "We load/store these using a pair instruction");

#if ENABLE(GC_VALIDATION)
inline const ClassInfo* VM::initializingObjectClass() const
{
    return m_initializingObjectClass;
}

inline bool VM::isInitializingObject() const
{
    return !!m_initializingObjectClass;
}

inline void VM::setInitializingObjectClass(const ClassInfo* initializingObjectClass)
{
    m_initializingObjectClass = initializingObjectClass;
}
#endif

inline Heap* WeakSet::heap() const
{
    return &m_vm->heap;
}

#if !ENABLE(C_LOOP)
extern "C" void SYSV_ABI sanitizeStackForVMImpl(VM*);
#endif

JS_EXPORT_PRIVATE void sanitizeStackForVM(VM&);
JS_EXPORT_PRIVATE void sanitizeStackForVMInCallSlowPath(VM&);

// While one of these is alive, properties can be put directly on an object whose Structure says hasImmutableProperties(); it changes
// nothing for any other object. It is for the places where the engine materializes a property the object logically already has: a
// static property table entry, a function's name, length or prototype, an error's stack, an arguments object's callee. Nothing
// inside it may run JavaScript: with assertions enabled it counts as a DisallowVMEntry too.
class AllowLazyMaterializationOfImmutableProperties {
    WTF_MAKE_NONCOPYABLE(AllowLazyMaterializationOfImmutableProperties);
    WTF_FORBID_HEAP_ALLOCATION;
public:
    explicit AllowLazyMaterializationOfImmutableProperties(VM& vm)
        : m_vm(vm)
    {
        ++m_vm.allowLazyMaterializationOfImmutablePropertiesCount;
#if ASSERT_ENABLED
        ++m_vm.disallowVMEntryCount;
#endif
    }

    ~AllowLazyMaterializationOfImmutableProperties()
    {
#if ASSERT_ENABLED
        ASSERT(m_vm.disallowVMEntryCount);
        --m_vm.disallowVMEntryCount;
#endif
        --m_vm.allowLazyMaterializationOfImmutablePropertiesCount;
    }

private:
    VM& m_vm;
};

} // namespace JSC


namespace WTF {

// Unfortunately we have a lot of code that uses JSC::VM without locally
// verifying its lifetime. Safer CPP checker needs to understand JSC::VM's
// lifetime threaded from JSC entrance. Until that, we explicitly suppress
// Ref<VM> lifetime checking by using ThreadSafeRefCountedWithSuppressingSaferCPPChecking.
template<> struct DefaultRefDerefTraits<JSC::VM> {
    static constexpr bool isDefaultImplementation = false;

    static ALWAYS_INLINE JSC::VM* refIfNotNull(JSC::VM* ptr)
    {
        if (ptr) [[likely]]
            ptr->refSuppressingSaferCPPChecking();
        return ptr;
    }

    static ALWAYS_INLINE JSC::VM& ref(JSC::VM& ref)
    {
        ref.refSuppressingSaferCPPChecking();
        return ref;
    }

    static ALWAYS_INLINE void derefIfNotNull(JSC::VM* ptr)
    {
        if (ptr) [[likely]]
            ptr->derefSuppressingSaferCPPChecking();
    }
};

} // namespace WTF


WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
