#pragma once

#include "HeapLimit.h"

// A counted reference to a VM's handle (bun_jsc::VmHandle): what any thread other than the
// VM's own uses to post work to it, keep its loop alive, or ask whether it may still run
// script. Valid however long it is held.
#include <wtf/SharedTask.h>
struct BunVmHandleRef;
extern "C" const BunVmHandleRef* Bun__VmHandle__retain(void* bunVM); // JS thread
extern "C" void Bun__VmHandle__retainRef(const BunVmHandleRef*); // any thread
extern "C" void Bun__VmHandle__release(const BunVmHandleRef*);
struct BunVmHandleRef {
    BunVmHandleRef() = delete;
    void ref() const { Bun__VmHandle__retainRef(this); }
    void deref() const { Bun__VmHandle__release(this); }
};
namespace JSC {
class TopExceptionScope;
}
namespace Bun {
class JSCommonJSModule;
struct RepeatedRequests;
// A TerminationException that has unwound past the outermost script frame (!vm.isEntered()) is the VM's stop arriving
// at native code that keeps running: take it off the VM, reset JSC's request flag as an entry-scope exit would, forbid
// execution (WebCore's forbidExecution() at the same point). Beneath script it stays pending for JSC to unwind. True if
// taken. bindings.cpp.
bool takeTerminationOutsideScript(JSC::VM&, JSC::TopExceptionScope&);
}
extern "C" bool Bun__VM__takeTerminationOutsideScript(JSC::JSGlobalObject*);

// `bun_jsc::web_worker::WorkerKind`, or none.
enum class WorkerKind : uint8_t {
    None,
    Web,
    Node,
};
extern "C" void Bun__VmHandle__refKeepAlive(const BunVmHandleRef*, int delta);
extern "C" void Bun__VmHandle__wake(const BunVmHandleRef*); // any thread
// Node's can_call_into_js(): false once the VM's stop was requested (terminate()/exit/teardown). Any thread.
extern "C" bool Bun__VmHandle__scriptAllowed(const BunVmHandleRef*);
// The handle's state byte, so hot paths test it inline (BUN_VM_HANDLE_STATE_OPEN == bun_jsc::vm_handle::State::Open).
extern "C" const unsigned char* Bun__VmHandle__stateAddress(const BunVmHandleRef*);
#define BUN_VM_HANDLE_STATE_OPEN 0
#include <atomic>
inline bool Bun__VmHandle__scriptAllowedInline(const unsigned char* state)
{
    // Rust's AtomicU8 has the layout of u8; a relaxed load pairs with its stores.
    return reinterpret_cast<const std::atomic<unsigned char>*>(state)->load(std::memory_order_relaxed) == BUN_VM_HANDLE_STATE_OPEN;
}

namespace WebCore {

class ExtendedDOMClientIsoSubspaces;
class ExtendedDOMIsoSubspaces;
class JSBuiltinFunctions;

class DOMWrapperWorld;
}

#include "root.h"
#include <wtf/SentinelLinkedList.h>

#include "ExtendedDOMClientIsoSubspaces.h"
#include "ExtendedDOMIsoSubspaces.h"
#include "DOMIsoSubspaces.h"
#include "BunBuiltinNames.h"
// #include "WebCoreJSBuiltins.h"
// #include "WorkerThreadType.h"
#include <wtf/AbstractRefCountedAndCanMakeWeakPtr.h>
#include <wtf/Box.h>
#include <wtf/Function.h>
#include <wtf/HashCountedSet.h>
#include <wtf/HashSet.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/RefPtr.h>
#include <wtf/UniqueRef.h>
#include <JavaScriptCore/IsoHeapCellType.h>
#include <JavaScriptCore/WeakInlines.h>
#include <wtf/StdLibExtras.h>
#include <wtf/WeakHashSet.h>
#include "JSCTaskScheduler.h"
#include "BunCommonStrings.h"
#include "Bindgen/SchemaStrings.h"
#include "NodeVMOptionNames.h"
#include "NodeVMSourceOriginCache.h"
#include <JavaScriptCore/HeapObserver.h>
#include <JavaScriptCore/WeakGCSet.h>
namespace Zig {
class GlobalObject;
}
class VersionSqlite3;

namespace Bun {
class GCPerformanceEntries;
class StrongRootBlock;
struct IsolatedInternalModule;

// In ModuleLoader.rs too.
struct SourceFileState {
    int64_t modifiedAt { 0 };
    int64_t changedAt { 0 };
    int64_t size { 0 };
    bool isFile { false };
    bool isSettled { false };

    // False if the file was written shortly before its state was read, as another write may leave the same times.
    bool isKnownToEqual(const SourceFileState& other) const { return isSettled && modifiedAt == other.modifiedAt && changedAt == other.changedAt && size == other.size; }
};

struct IsolatedSource {
    // A Zig::SourceProvider.
    RefPtr<JSC::SourceProvider> provider;
    SourceFileState file;
    // See IsolatedModuleCache::didUnloadModule().
    bool isModuleUnloaded { false };
};

// JSC measures the live size of the heap at the end of each collection, but only
// publishes it per scope: an eden collection updates
// Heap::sizeAfterLastEdenCollection() and a full collection updates
// Heap::sizeAfterLastFullCollection(), so one of the two is always stale. The
// combined counter (Heap::m_sizeAfterLastCollect) has no accessor. Attached to
// the heap for the life of the VM, this copies the counter of whichever scope
// just finished. Unlike Heap::size(), reading it does not walk the heap.
class HeapSizeAfterLastCollection final : public JSC::HeapObserver {
    WTF_MAKE_NONCOPYABLE(HeapSizeAfterLastCollection);

public:
    explicit HeapSizeAfterLastCollection(JSC::Heap& heap)
        : m_heap(heap)
    {
        m_heap.addObserver(this);
    }

    ~HeapSizeAfterLastCollection() final
    {
        m_heap.removeObserver(this);
    }

    // 0 until the first collection of this heap finishes.
    size_t get() const { return m_sizeAfterLastCollection; }

private:
    void willGarbageCollect() final {}

    // Heap::didFinishCollection() notifies observers after updateAllocationLimits()
    // stored this collection's size, in the end phase of the collection, while
    // the mutator is stopped. The mutator reads m_sizeAfterLastCollection once
    // it resumes, the same way it reads JSC's own counters.
    void didGarbageCollect(JSC::CollectionScope scope) final
    {
        m_sizeAfterLastCollection = scope == JSC::CollectionScope::Full
            ? m_heap.sizeAfterLastFullCollection()
            : m_heap.sizeAfterLastEdenCollection();
    }

    JSC::Heap& m_heap;
    size_t m_sizeAfterLastCollection { 0 };
};
}

namespace JSC {
struct HashTableValue;
class DecoderStringTable;
class PrelinkedModuleGraph;
}

namespace Bun {
// Out-of-line `JSC::Structure::create` / `JSC::reifyStaticProperties` for the
// once-per-class setup paths, so each wrapper class doesn't inline them.
JSC::Structure* createClassStructure(JSC::VM&, JSC::JSGlobalObject*, JSC::JSValue prototype, JSC::TypeInfo, const JSC::ClassInfo*, JSC::IndexingType = JSC::NonArray, unsigned inlineCapacity = 0);
void reifyStaticPropertyTable(JSC::VM&, const JSC::ClassInfo*, std::span<const JSC::HashTableValue>, JSC::JSObject&);
// `JSC::allocateCell` for a fieldless `JSNonFinalObject` subclass living in `vm.plainObjectSpace()` (prototype objects).
void* allocatePlainObjectCell(JSC::VM&, size_t);
// `JSC_TO_STRING_TAG_WITHOUT_TRANSITION()`, out of line.
void putToStringTagWithoutTransition(JSC::VM&, JSC::JSObject*, const JSC::ClassInfo*);
}

namespace WebCore {
using namespace JSC;
using namespace Zig;

enum class UseCustomHeapCellType { Yes,
    No };

class JSHeapData {
    WTF_MAKE_NONCOPYABLE(JSHeapData);
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(JSHeapData);
    friend class JSVMClientData;

public:
    JSHeapData(JSC::Heap&);
    ~JSHeapData();

    static JSHeapData* ensureHeapData(JSC::Heap&);

    Lock& lock() { return m_lock; }
    ExtendedDOMIsoSubspaces& subspaces() { return *m_subspaces.get(); }

    Vector<JSC::IsoSubspace*>& outputConstraintSpaces() { return m_outputConstraintSpaces; }

    template<typename Func>
    void forEachOutputConstraintSpace(const Func& func)
    {
        for (auto* space : m_outputConstraintSpaces)
            func(*space);
    }

private:
    Lock m_lock;

private:
    std::unique_ptr<ExtendedDOMIsoSubspaces> m_subspaces;
    JSC::IsoSubspace m_domConstructorSpace;
    JSC::IsoSubspace m_domNamespaceObjectSpace;

    Vector<JSC::IsoSubspace*> m_outputConstraintSpaces;
};

DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(JSVMClientData);

// WebCore's JSVMClientDataClient: something holding JSC::Weak<> handles into a VM whose C++ owner
// can outlive that VM registers here so ~JSVMClientData can tell it to let go first
// (willDestroyVM). As upstream, only worker VMs' clients register — the main VM lives for the
// process. Unlike upstream (WeakHashSet), Bun links clients intrusively: two pointer stores to
// register, and the client unlinks itself in its destructor (VM thread, which the Weak<> handles
// already require).
class JSVMClientDataClient : public BasicRawSentinelNode<JSVMClientDataClient> {
public:
    virtual ~JSVMClientDataClient() = default;
    virtual void willDestroyVM() = 0;
};

class JSVMClientData : public JSC::VM::ClientData {
    WTF_MAKE_NONCOPYABLE(JSVMClientData);
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(JSVMClientData, JSVMClientData);

public:
    explicit JSVMClientData(JSC::VM&, RefPtr<JSC::SourceProvider>);

    virtual ~JSVMClientData();

    static void create(JSC::VM*, void* bunVM, WorkerKind);

    JSHeapData& heapData() { return *m_heapData; }
    BunBuiltinNames& builtinNames() { return m_builtinNames; }
    JSBuiltinFunctions& builtinFunctions() { return *m_builtinFunctions; }

    String overrideSourceURL(const StackFrame&, const String& originalSourceURL) const
    {
        return originalSourceURL;
    }

    WebCore::DOMWrapperWorld& normalWorld() { return *m_normalWorld; }

    // NODE_V8_COVERAGE reports the modules whose code has been collected too.
    bool keepsModulesForCoverage { false };
    Vector<Ref<JSC::SourceProvider>> modulesKeptForCoverage;
    unsigned preciseCoverageSessions { 0 };
    bool isCollectingCoverage() const { return keepsModulesForCoverage || preciseCoverageSessions; }
    // Copies, by the ID of the original. An original has Weak handles, which must not outlive the heap.
    HashMap<JSC::SourceID, Ref<JSC::SourceProvider>> vmScriptsKeptForCoverage;

    JSC::ConsoleClient& consoleClient() { return m_consoleClient; }

    JSC::GCClient::IsoSubspace& domConstructorSpace() { return m_domConstructorSpace; }

    ExtendedDOMClientIsoSubspaces& clientSubspaces() { return *m_clientSubspaces.get(); }

    // Public so Bun::commonStrings(vm) below is a static_cast and a member load.
    Bun::CommonStrings commonStrings;
    Bun::Bindgen::SchemaStrings schemaStrings;

    Bun::NodeVMOptionNames& nodeVMOptionNames() { return m_nodeVMOptionNames; }
    Bun::NodeVMSourceOriginCache& nodeVMSourceOriginCache() { return m_nodeVMSourceOriginCache; }

    // Live size of the heap as measured by the most recent collection, eden or full.
    size_t heapSizeAfterLastCollection() const { return m_heapSizeAfterLastCollection.get(); }

    void didCreateGlobalObject(JSC::JSGlobalObject*);
    size_t globalObjectCount() const;

    // The VM's default (first) Zig::GlobalObject: what defaultGlobalObject(JSC::VM&) returns on threads whose thread-local
    // default is not this VM's, e.g. the collector thread running a collection's end phase. gcProtect'ed for the VM's life.
    JSC::JSGlobalObject* defaultGlobalObject { nullptr };

    // `bun test --isolate` loads DOM packages into this global, which outlives the test files. gcProtect'ed for the VM's life.
    JSC::JSGlobalObject* testEnvironmentRealm { nullptr };

    // Idle full collections GarbageCollectionController requested that have not finished (see
    // Bun__JSC_onBeforeWait). Counted up on the JS thread, down at the end of each one's end phase, on either thread.
    std::atomic<unsigned> idleCollectionsPending { 0 };
    // Their GCRequest::didFinishEndPhase, made once (JSC__VM__collectAsyncIdle).
    RefPtr<WTF::SharedTask<void()>> idleCollectionDidFinish;

    // The eden activity callback of the heap is a HeapSampler.
    bool isSamplingHeap { false };

    // Null until this VM has an observer of node:perf_hooks' 'gc' entries.
    RefPtr<Bun::GCPerformanceEntries> gcPerformanceEntries;
    // Bun.gc(true) or gc() is on the stack, and asks for this.
    std::optional<JSC::CollectionScope> forcedCollection;

    void* bunVM;
    // A count on the Rust VmHandle for this VM: what any *other* thread uses to post work / ref the loop (never bunVM).
    RefPtr<const ::BunVmHandleRef> vmHandle;
    // vmHandle's state byte (Bun__VmHandle__stateAddress): the per-callback "may run script" test is one load.
    const unsigned char* vmHandleState { nullptr };
    ALWAYS_INLINE bool scriptAllowed() const { return Bun__VmHandle__scriptAllowedInline(vmHandleState); }
    // Stopping: the stop has been requested (any thread; `!scriptAllowed()`). Stopped: it has been carried out on
    // this thread and JSC forbids execution. Either way no script may be entered on this VM.
    ALWAYS_INLINE bool isStoppingOrStopped(const JSC::VM& vm) const { return !scriptAllowed() || vm.executionForbidden(); }
    Bun::JSCTaskScheduler deferredWorkTimer;

    // Of their long external strings that are alive, which stay on this thread. The last of them can outlive this.
    const Box<HashCountedSet<const void*>> charactersOfAddons { Box<HashCountedSet<const void*>>::create() };

    // One slot per string of the executable's module-info string table,
    // filled on first use so each name is atomized once however many chunks
    // import or export it (BunAnalyzeTranspiledModule.cpp).
    Vector<JSC::Identifier> sharedModuleInfoIdentifiers;

    // "process", "stdout" and "stderr", atomized by the first jsFunctionIsStandardOutputStream.
    std::array<JSC::Identifier, 3> standardOutputStreamNames;

    // Counts `delete require.cache[key]`, also of a key that is not there.
    uint32_t requireCacheDeletions { 0 };
    // Boxed, because a sweep can remove one module's record while another's is in use.
    WTF::HashMap<const Bun::JSCommonJSModule*, std::unique_ptr<Bun::RepeatedRequests>> repeatedRequests;

    // Linked list of StrongRootBlock cells backing bun_jsc::Strong handles
    // (see StrongRootBlock.h). Raw pointers into the GC heap: they are rooted
    // by a SimpleMarkingConstraint registered in JSVMClientData::create(), so
    // no HandleSet node is needed and no GlobalObject owns them (ShadowRealm /
    // node:vm / `bun test --isolate` globals share one list).
    Bun::StrongRootBlock* m_strongRootBlockHead { nullptr };
    Bun::StrongRootBlock* m_strongRootBlockFree { nullptr };
    // First of the active blocks that are not full. They are already rooted via m_strongRootBlockHead.
    Bun::StrongRootBlock* m_strongRootBlockWithRoom { nullptr };
    JSC::Structure* m_strongRootBlockStructure { nullptr };

    // Backing storage for Bun::IsolatedModuleCache (see IsolatedModuleCache.h).
    // All access should go through that class. Stored as the JSC base type to
    // avoid pulling ZigSourceProvider.h into this header; the cache class
    // downcasts on lookup. Values hold strong refs by design: this map is the
    // only owner once the previous global is GC'd, so a weak map would empty
    // after every swap.
    WTF::HashMap<WTF::String, Bun::IsolatedSource> isolationSourceProviderCache;
    Vector<Bun::IsolatedInternalModule> isolationInternalModules;

    void reconcileWeakReferencesAtGCEnd(JSC::VM&, JSC::CollectionScope) final;

    struct CloneStructure {
        uint64_t keyListID { 0 };
        JSC::Structure* structure { nullptr };
    };
    CloneStructure& cloneStructureFor(uint64_t keyListID) { return m_cloneStructures[(keyListID * 0x9E3779B97F4A7C15) >> 58]; }

    // The structures of the last objects that were made for `req.headers`, and the names that they were made for.
    struct RequestHeadersStructures {
        struct Entry {
            Vector<uint8_t> names;
            JSC::Structure* structure { nullptr };
        };
        std::array<Entry, 4> entries;
        size_t next { 0 };
        // Of Object.prototype, when they were made. Each realm has one of its own.
        JSC::Structure* ofObjectPrototype { nullptr };
    };
    RequestHeadersStructures& requestHeadersStructures() { return m_requestHeadersStructures; }

    JSC::DecoderStringTable* decoderStringTable() final { return m_decoderStringTable.get(); }
    void setDecoderStringTable(std::span<const uint8_t>);

    // The executable's pre-resolved module graph for this VM, created on first use over decoderStringTable() from the
    // standalone module graph; null when there is none (or it does not validate).
    JSC::PrelinkedModuleGraph* prelinkedModuleGraph(JSC::VM&);

private:
    bool isWebCoreJSClientData() const final { return true; }

    std::array<CloneStructure, 64> m_cloneStructures {};
    RequestHeadersStructures m_requestHeadersStructures;
    std::unique_ptr<JSC::DecoderStringTable> m_decoderStringTable;
    RefPtr<JSC::PrelinkedModuleGraph> m_prelinkedModuleGraph;
    bool m_prelinkedModuleGraphChecked { false };

    // Frees a per-VM `JSHeapData` but leaves the process-wide `useGlobalGC`
    // singleton alone (it is shared by every VM). On the default `!useGlobalGC`
    // path `ensureHeapData` allocates a fresh `JSHeapData` per VM, so without
    // freeing it every terminated worker leaks its `JSHeapData` plus the
    // FastMalloc-backed `IsoSubspace`s it embeds.
    struct JSHeapDataDeleter {
        void operator()(JSHeapData*) const;
    };

    BunBuiltinNames m_builtinNames;
    std::unique_ptr<JSBuiltinFunctions> m_builtinFunctions;

    // Owns the per-VM `JSHeapData`. Declared *before* the client `IsoSubspace`
    // members below so it is destroyed *after* them (members destruct in
    // reverse declaration order): each client `GCClient::IsoSubspace` holds a
    // `LocalAllocator` whose `~LocalAllocator` unlinks itself from a
    // `BlockDirectory` that lives inside the server-side `JSHeapData`, so the
    // `JSHeapData` must outlive them.
    std::unique_ptr<JSHeapData, JSHeapDataDeleter> m_heapData;

    RefPtr<WebCore::DOMWrapperWorld> m_normalWorld;
    const UniqueRef<JSC::ConsoleClient> m_consoleClient;
    JSC::GCClient::IsoSubspace m_domConstructorSpace;
    JSC::GCClient::IsoSubspace m_domNamespaceObjectSpace;

    std::unique_ptr<ExtendedDOMClientIsoSubspaces> m_clientSubspaces;

    Bun::NodeVMOptionNames m_nodeVMOptionNames;
    Bun::NodeVMSourceOriginCache m_nodeVMSourceOriginCache;

    Bun::HeapSizeAfterLastCollection m_heapSizeAfterLastCollection;
    JSC::WeakGCSet<JSC::JSGlobalObject> m_globalObjects;

    SentinelLinkedList<JSVMClientDataClient, BasicRawSentinelNode<JSVMClientDataClient>> m_clients;
    Vector<VersionSqlite3*> m_sqliteDatabases;
    WorkerKind m_workerKind { WorkerKind::None };

public:
    Bun::HeapLimitState heapLimit;
    // upstream's `&vm != commonVMOrNull()`
    bool isWorkerVM() const { return m_workerKind != WorkerKind::None; }
    bool isNodeWorkerVM() const { return m_workerKind == WorkerKind::Node; }
    // VM thread. Unlinking is the client's own (`remove()` in its destructor).
    void addClient(JSVMClientDataClient& client) { m_clients.append(&client); }
    // VM thread. The bun:sqlite connections this VM has; each one removes itself in its destructor.
    Vector<VersionSqlite3*>& sqliteDatabases() { return m_sqliteDatabases; }
};

} // namespace WebCore

SPECIALIZE_TYPE_TRAITS_BEGIN(WebCore::JSVMClientData)
static bool isType(const JSC::VM::ClientData& clientData) { return clientData.isWebCoreJSClientData(); }
SPECIALIZE_TYPE_TRAITS_END()

namespace WebCore {

// Byte offsets of a wrapper class's client- and server-subspace slots
// (owned-pointer members of the two subspace tables). See BUN_SUBSPACE_SLOTS.
struct SubspaceSlots {
    size_t clientOffset;
    size_t serverOffset;
};

#define BUN_SUBSPACE_SLOTS(clientMember, serverMember)                           \
    ::WebCore::SubspaceSlots                                                     \
    {                                                                            \
        OBJECT_OFFSETOF(::WebCore::ExtendedDOMClientIsoSubspaces, clientMember), \
            OBJECT_OFFSETOF(::WebCore::ExtendedDOMIsoSubspaces, serverMember)    \
    }

// The type-independent part of `subspaceForImpl` (creating the server and
// client subspaces on first use), compiled once instead of per wrapper class.
// Everything that depends on `T` is a small per-`T` constant table.
struct SubspaceForInit {
    unsigned cellSize;
    uint8_t numberOfLowerTierPreciseCells;
    enum class CellType : uint8_t { Cell,
        Destructible,
        Custom } cellType;
    bool hasOutputConstraints;
};

JSC::GCClient::IsoSubspace* subspaceForImplSlow(JSC::VM&, const SubspaceForInit&, SubspaceSlots, const JSC::HeapCellType& (*getCustomHeapCellType)());

template<typename T, UseCustomHeapCellType useCustomHeapCellType>
inline constexpr SubspaceForInit subspaceForInit {
    sizeof(T),
    T::numberOfLowerTierPreciseCells,
    useCustomHeapCellType == UseCustomHeapCellType::Yes   ? SubspaceForInit::CellType::Custom
        : std::is_base_of_v<JSC::JSDestructibleObject, T> ? SubspaceForInit::CellType::Destructible
                                                          : SubspaceForInit::CellType::Cell,
    static_cast<void (*)(JSC::JSCell*, JSC::SlotVisitor&)>(T::visitOutputConstraints) != static_cast<void (*)(JSC::JSCell*, JSC::SlotVisitor&)>(JSC::JSCell::visitOutputConstraints),
};

// Holds only `T::destroy`, so every VM uses the same one.
template<typename T>
const JSC::HeapCellType& customHeapCellType()
{
    static NeverDestroyed<JSC::IsoHeapCellType> heapCellType { JSC::IsoHeapCellType::Args<T>() };
    return heapCellType;
}

// A non-public destroy can only be an override.
template<typename T, typename From>
inline constexpr bool inheritsDestroy = [] {
    using Destroy = void (*)(JSC::JSCell*);
    if constexpr (requires { static_cast<Destroy>(&T::destroy) == static_cast<Destroy>(&From::destroy); })
        return static_cast<Destroy>(&T::destroy) == static_cast<Destroy>(&From::destroy);
    else
        return false;
}();

// JSCell::destroy runs no destructor, and that of another base class only its own.
template<typename T>
inline constexpr bool destroySkipsMembers = [] {
    if constexpr (requires { typename T::Base; })
        return inheritsDestroy<T, JSC::JSCell> || (inheritsDestroy<T, typename T::Base> && __datasizeof(T) != __datasizeof(typename T::Base));
    else
        return inheritsDestroy<T, JSC::JSCell>;
}();

template<typename T, UseCustomHeapCellType useCustomHeapCellType>
ALWAYS_INLINE JSC::GCClient::IsoSubspace* subspaceForImpl(JSC::VM& vm, SubspaceSlots slots)
{
    static_assert(useCustomHeapCellType == UseCustomHeapCellType::Yes || std::is_base_of_v<JSC::JSDestructibleObject, T> || T::needsDestruction == JSC::DoesNotNeedDestruction);
    static_assert(std::is_trivially_destructible_v<T> || (T::needsDestruction != JSC::DoesNotNeedDestruction && !destroySkipsMembers<T>),
        "the GC never runs the destructors of this cell type's members; set `needsDestruction` and define `static void destroy(JSC::JSCell*)`");
    auto& clientData = *downcast<JSVMClientData>(vm.clientData);
    auto* clientSpace = *reinterpret_cast<JSC::GCClient::IsoSubspace**>(reinterpret_cast<uint8_t*>(&clientData.clientSubspaces()) + slots.clientOffset);
    if (clientSpace)
        return clientSpace;
    if constexpr (useCustomHeapCellType == UseCustomHeapCellType::Yes)
        return subspaceForImplSlow(vm, subspaceForInit<T, useCustomHeapCellType>, slots, customHeapCellType<T>);
    else
        return subspaceForImplSlow(vm, subspaceForInit<T, useCustomHeapCellType>, slots, nullptr);
}

static JSVMClientData* clientData(JSC::VM& vm)
{
    return downcast<JSVMClientData>(vm.clientData);
}

static inline BunBuiltinNames& builtinNames(JSC::VM& vm)
{
    return clientData(vm)->builtinNames();
}

} // namespace WebCore

namespace Bun {

ALWAYS_INLINE CommonStrings& commonStrings(JSC::VM& vm)
{
    return static_cast<WebCore::JSVMClientData*>(vm.clientData)->commonStrings;
}

} // namespace Bun

inline void* bunVM(JSC::VM& vm)
{
    return WebCore::clientData(vm)->bunVM;
}

namespace WebCore {
using JSVMClientData = WebCore::JSVMClientData;
using JSHeapData = WebCore::JSHeapData;

}
