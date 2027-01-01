#include "config.h"

#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/ArrayConstructor.h"
#include "JavaScriptCore/EntryFrame.h"
#include "JavaScriptCore/Protect.h"
#include "JavaScriptCore/VMEntryRecord.h"

#include "ModuleGraph.h"
#include "NodeAsyncHooks.h"
#include "ZigGlobalObject.h"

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
        if (JSValue asyncContext = globalObject->asyncContextData()->getInternalField(0); asyncContext.isCell() && !currentModuleGraph(globalObject)) {
            asyncContextOfLoadedFile = asyncContext.asCell();
            gcProtect(asyncContextOfLoadedFile);
        }
    }
    if (isJob)
        globalObject->asyncContextData()->putInternalField(vm, 0, jsUndefined());
}

void updateOnEachMicrotaskTick(VM&);

FileOfLoaderScope::FileOfLoaderScope(Zig::GlobalObject* globalObject, JSModuleGraph* graph)
    : m_wasInFileOfLoader(isInFileOfLoader)
{
    VM& vm = globalObject->vm();
    // A graph has a context of its own. require() runs the file as a part of its caller.
    // On a VM that Threads take turns on, the next file may be another Thread's.
    if (graph || vm.m_synchronousModuleQueue || vm.isThreadVM())
        return;
    isInFileOfLoader = true;
    if (!asyncContextOfLoadedFile) [[likely]]
        return;
    auto* asyncContextData = globalObject->asyncContextData();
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

// The engine sets the callback of whenIdle() aside with them.
void setEntriesWithoutTrackingAside(VM& vm, const ScopedLambda<void()>& function)
{
    auto entries = std::exchange(entriesWithoutTracking, nullptr);
    function();
    if (!entries)
        return;
    entriesWithoutTracking = WTF::move(entries);
    updateOnEachMicrotaskTick(vm);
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

// True: this is called when AsyncLocalStorage or AsyncResource is constructed; in an executable that was compiled ahead of time, when a frame is put in place for the first time.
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
