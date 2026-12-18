#include "config.h"

#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/ArrayConstructor.h"
#include "JavaScriptCore/EntryFrame.h"
#include "JavaScriptCore/APICast.h"
#include "JavaScriptCore/JSFinalizationRegistry.h"
#include "JavaScriptCore/MicrotaskQueueInlines.h"
#include "JavaScriptCore/Protect.h"
#include "JavaScriptCore/VMEntryRecord.h"

#include "ModuleGraph.h"
#include "NodeAsyncHooks.h"
#include "ZigGlobalObject.h"
#include "NodeAsyncHooks.h"
#include "NodeVM.h"

namespace Bun {

using namespace JSC;

// A job puts back the async context that was in place in front of it if async contexts were tracked when it began. The constructors of
// AsyncLocalStorage and AsyncResource turn tracking on; in an executable that was compiled ahead of time the first frame that is put in
// place does, and the constructors only say that one of them has run. The jobs that began before that, as the body of the main module
// does, are finished here: behind each of them no async context is in place, as in front of it.
//
// The files of one import graph can run in several jobs. What such a job leaves goes to the file that the loader runs next in the same
// microtask checkpoint, and to nothing else.

// An entry into script that is in progress, and where it was made from.
struct EntryIntoScript {
    EntryFrame* frame;
    EntryFrame* outerFrame;
    CallFrame* outerCallFrame;
    void* outerCallee;
};

// Innermost first.
using EntriesIntoScript = Vector<EntryIntoScript, 4>;

struct EntriesWithoutTracking {
    // In progress since the first constructor ran.
    EntriesIntoScript sinceFirstConstructor;
    // Made after that, and in progress since the first frame was put in place.
    EntriesIntoScript sinceFirstFrame;
    bool firstConstructorRanInFileOfLoader { false };
};

static thread_local std::unique_ptr<EntriesWithoutTracking> entriesWithoutTracking;
static thread_local bool trackingWaitsForFirstFrame;
static thread_local bool isInFileOfLoader;
// Protected from the collector.
static thread_local JSCell* asyncContextOfLoadedFile;
// The entry below the job in progress that has taken it.
static thread_local std::optional<EntryFrame*> frameBelowJobThatTookAsyncContext;

static void* calleeOf(CallFrame* callFrame)
{
    return callFrame ? callFrame->callee().rawPtr() : nullptr;
}

static EntriesIntoScript entriesInProgress(VM& vm)
{
    EntriesIntoScript entries;
    for (EntryFrame* frame = vm.topEntryFrame; frame;) {
        VMEntryRecord* record = vmEntryRecord(frame);
        entries.append({ frame, record->prevTopEntryFrame(), record->prevTopCallFrame(), calleeOf(record->prevTopCallFrame()) });
        frame = record->prevTopEntryFrame();
    }
    return entries;
}

// Takes out the entries that have returned. True if the job that has just ended is the outermost of them.
static bool takeEntriesThatReturned(VM& vm, EntriesIntoScript& entries)
{
    EntryFrame* top = vm.topEntryFrame;
    size_t count = 0;
    while (count < entries.size() && (!top || entries[count].frame < top))
        ++count;
    if (!count)
        return false;
    EntryIntoScript outermost = entries[count - 1];
    entries.removeAt(0, count);
    return outermost.outerFrame == top && outermost.outerCallFrame == vm.topCallFrame && outermost.outerCallee == calleeOf(vm.topCallFrame);
}

bool waitsForMicrotasksThatBeganWithoutAsyncContextTracking()
{
    return entriesWithoutTracking || frameBelowJobThatTookAsyncContext;
}

void forgetAsyncContextOfLoadedFile()
{
    frameBelowJobThatTookAsyncContext = std::nullopt;
    if (auto* asyncContext = std::exchange(asyncContextOfLoadedFile, nullptr)) [[unlikely]]
        gcUnprotect(asyncContext);
}

void didFinishMicrotaskThatMayHaveBegunWithoutAsyncContextTracking(VM& vm, Zig::GlobalObject* globalObject)
{
    bool isJobOfLoader = frameBelowJobThatTookAsyncContext == vm.topEntryFrame;
    bool isJob = isJobOfLoader;
    if (auto* entries = entriesWithoutTracking.get()) {
        if (takeEntriesThatReturned(vm, entries->sinceFirstConstructor)) {
            isJob = true;
            isJobOfLoader |= entries->firstConstructorRanInFileOfLoader;
        }
        isJob |= takeEntriesThatReturned(vm, entries->sinceFirstFrame);
        if (entries->sinceFirstConstructor.isEmpty() && entries->sinceFirstFrame.isEmpty())
            entriesWithoutTracking = nullptr;
    }
    if (isJobOfLoader) {
        forgetAsyncContextOfLoadedFile();
        if (JSValue asyncContext = globalObject->m_asyncContextData->getInternalField(0); asyncContext.isCell() && !currentModuleGraph(globalObject)) {
            asyncContextOfLoadedFile = asyncContext.asCell();
            gcProtect(asyncContextOfLoadedFile);
        }
    }
    if (isJob)
        globalObject->m_asyncContextData->putInternalField(vm, 0, jsUndefined());
}

void updateOnEachMicrotaskTick(VM&);

FileOfLoaderScope::FileOfLoaderScope(Zig::GlobalObject* globalObject, JSModuleGraph* graph)
    : m_wasInFileOfLoader(isInFileOfLoader)
{
    VM& vm = globalObject->vm();
    // A graph has a context of its own. require() runs the file as a part of its caller.
    if (graph || vm.m_synchronousModuleQueue)
        return;
    isInFileOfLoader = true;
    if (!asyncContextOfLoadedFile) [[likely]]
        return;
    auto* asyncContextData = globalObject->m_asyncContextData.get();
    if (!asyncContextData->getInternalField(0).isUndefined())
        return;
    asyncContextData->putInternalField(vm, 0, asyncContextOfLoadedFile);
    forgetAsyncContextOfLoadedFile();
    frameBelowJobThatTookAsyncContext = vm.topEntryFrame;
    updateOnEachMicrotaskTick(vm);
}

FileOfLoaderScope::~FileOfLoaderScope()
{
    isInFileOfLoader = m_wasInFileOfLoader;
}

static void waitForMicrotasksInProgress(VM& vm)
{
    updateOnEachMicrotaskTick(vm);
    vm.whenIdle([&vm] {
        entriesWithoutTracking = nullptr;
        updateOnEachMicrotaskTick(vm);
    });
}

static void waitForEntriesFromBeforeFirstConstructor(VM& vm)
{
    ASSERT(!entriesWithoutTracking);
    entriesWithoutTracking = std::make_unique_for_overwrite<EntriesWithoutTracking>();
    entriesWithoutTracking->sinceFirstConstructor = entriesInProgress(vm);
    entriesWithoutTracking->firstConstructorRanInFileOfLoader = isInFileOfLoader;
    waitForMicrotasksInProgress(vm);
}

void beginTrackingAsyncContexts(JSC::JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    if (vm.isAsyncContextTrackingEnabled())
        return;
    globalObject->setAsyncContextTrackingEnabled(true);
    if (!trackingWaitsForFirstFrame) {
        waitForEntriesFromBeforeFirstConstructor(vm);
        return;
    }

    if (!entriesWithoutTracking)
        entriesWithoutTracking = std::make_unique_for_overwrite<EntriesWithoutTracking>();
    auto& sinceFirstConstructor = entriesWithoutTracking->sinceFirstConstructor;
    EntriesIntoScript entries = entriesInProgress(vm);
    // Those that have returned without a job ending since.
    while (!sinceFirstConstructor.isEmpty() && !entries.containsIf([&](auto& entry) { return entry.frame == sinceFirstConstructor.first().frame; }))
        sinceFirstConstructor.removeAt(0);
    if (!sinceFirstConstructor.isEmpty())
        entries.shrink(entries.findIf([&](auto& entry) { return entry.frame == sinceFirstConstructor.first().frame; }));
    entriesWithoutTracking->sinceFirstFrame = WTF::move(entries);
    waitForMicrotasksInProgress(vm);
}

extern "C" bool Bun__VM__startEmittingAsyncHooksEvents(void* bunVM);

// Answers whether the CommonJS entry point is running.
JSC_DEFINE_HOST_FUNCTION(jsSetAsyncHooksSink, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    globalObject->setDiagnosticsHook(DiagnosticsHook::AsyncHooks, dynamicDowncast<JSFunction>(callFrame->argument(0)));
    return JSValue::encode(jsBoolean(Bun__VM__startEmittingAsyncHooksEvents(globalObject->bunVM())));
}

// Not a ShadowRealm, whose objects must not leave it.
static bool sharesPromiseHooks(JSGlobalObject* realm)
{
    return !isRetiredTestIsolationRealm(realm) && (realm == defaultGlobalObject(realm->vm()) || realm->inherits<NodeVMGlobalObject>());
}

JSC_DEFINE_HOST_FUNCTION(jsSetPromiseHooks, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto hook = [&](unsigned index) -> JSObject* {
        JSValue value = callFrame->argument(index);
        return value.isCallable() ? asObject(value) : nullptr;
    };
    globalObject->vm().setPromiseHooks(hook(0), hook(1), hook(2), hook(3), sharesPromiseHooks);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsGetPromiseHooks, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    VM& vm = globalObject->vm();
    MarkedArgumentBuffer hooks;
    for (auto which : { VM::PromiseHook::Init, VM::PromiseHook::Before, VM::PromiseHook::After, VM::PromiseHook::Settled }) {
        JSObject* hook = vm.promiseHook(which);
        hooks.append(hook ? JSValue(hook) : jsUndefined());
    }
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), hooks));
}

static JSFinalizationRegistry* collectedResources(Zig::GlobalObject* globalObject)
{
    return uncheckedDowncast<JSFinalizationRegistry>(globalObject->diagnosticsHook(DiagnosticsHook::CollectedAsyncResources));
}

JSC_DEFINE_HOST_FUNCTION(jsDestroyCollectedResources, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    collectedResources(globalObject)->runFinalizationCleanup(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    scope.release();
    emitAsyncHooksEvent(globalObject, AsyncHooksEvent::ManyResourcesCollected);
    return JSValue::encode(jsUndefined());
}

// The registry calls back from the event loop, which a program that only runs microtasks does not get to.
JSC_DEFINE_HOST_FUNCTION(jsWatchCollectedResources, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    VM& vm = lexicalGlobalObject->vm();
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (vm.hasCompiledCode())
        return JSValue::encode(jsUndefined());
    globalObject->setDiagnosticsHook(DiagnosticsHook::CollectedAsyncResources, callFrame->argument(0).getObject());
    globalObject->setDiagnosticsHook(DiagnosticsHook::DestroyCollectedAsyncResources, JSFunction::create(vm, globalObject, 0, String(), jsDestroyCollectedResources, ImplementationVisibility::Private));
    vm.heap.addGCCompletionCallback({ [](JSContextGroupRef group, void*) {
        VM& vm = *toJS(group);
        if (WebCore::clientData(vm)->isStoppingOrStopped(vm))
            return;
        auto* globalObject = defaultGlobalObject(vm);
        auto* registry = collectedResources(globalObject);
        if (registry && registry->deadCount(Locker { registry->cellLock() }) >= 16384)
            vm.queueMicrotask({ nullptr, JSC::InternalMicrotask::BunPerformMicrotaskJob, 0, globalObject, globalObject->diagnosticsHook(DiagnosticsHook::DestroyCollectedAsyncResources), jsUndefined() });
    } });
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsEnqueueUntrackedMicrotask, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSC::QueuedTask task { nullptr, JSC::InternalMicrotask::BunPerformMicrotaskJob, 0, globalObject, callFrame->argument(0), jsUndefined() };
    globalObject->vm().queueMicrotask(WTF::move(task));
    return JSValue::encode(jsUndefined());
}

JSValue emitAsyncHooksEventSlow(Zig::GlobalObject* globalObject, AsyncHooksEvent event, JSValue value, JSValue second)
{
    VM& vm = globalObject->vm();
    JSObject* sink = globalObject->diagnosticsHook(DiagnosticsHook::AsyncHooks);
    if (!sink || vm.hasPendingTerminationException() || WebCore::clientData(vm)->isStoppingOrStopped(vm))
        return {};
    // Compiled code counts on the native functions that make these resources to run no code.
    bool isMessagePortEvent = event >= AsyncHooksEvent::MessagePortInit && event <= AsyncHooksEvent::MessagePortDestroy;
    if (vm.hasCompiledCode() && (event < AsyncHooksEvent::EntryPointStart || isMessagePortEvent))
        return {};

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    MarkedArgumentBuffer args;
    args.append(jsNumber(static_cast<uint8_t>(event)));
    args.append(value);
    args.append(second);
    JSValue result = JSC::call(globalObject, sink, getCallData(sink), jsUndefined(), args);
    if (scope.exception()) [[unlikely]] {
        // What a hook throws ends the process in internal/async_hooks: this is a stack overflow, or the termination.
        (void)scope.tryClearException();
        return {};
    }
    return result;
}

extern "C" [[ZIG_EXPORT(nothrow)]] JSC::EncodedJSValue Bun__emitAsyncHooksEvent(JSC::JSGlobalObject* globalObject, uint8_t event, JSC::EncodedJSValue value, JSC::EncodedJSValue second)
{
    return JSValue::encode(emitAsyncHooksEventSlow(defaultGlobalObject(globalObject), static_cast<AsyncHooksEvent>(event), JSValue::decode(value), JSValue::decode(second)));
}

// True: this is called when the first AsyncLocalStorage or AsyncResource is constructed; in an executable that was compiled ahead of time, when a frame is put in place for the first time.
// False: only in such an executable, when one of the two is constructed for the first time.
JSC_DEFINE_HOST_FUNCTION(jsSetAsyncHooksEnabled, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    ASSERT(callFrame->argumentCount() == 1);
    VM& vm = globalObject->vm();
    bool isEnabled = callFrame->uncheckedArgument(0).toBoolean(globalObject);
    if (vm.isAsyncContextTrackingEnabled())
        return JSC::JSValue::encode(JSC::jsUndefined());

    if (!isEnabled) {
        if (trackingWaitsForFirstFrame)
            return JSC::JSValue::encode(JSC::jsUndefined());
        trackingWaitsForFirstFrame = true;
        waitForEntriesFromBeforeFirstConstructor(vm);
        return JSC::JSValue::encode(JSC::jsUndefined());
    }

    beginTrackingAsyncContexts(globalObject);
    return JSC::JSValue::encode(JSC::jsUndefined());
}

}
