#include "root.h"
#include "HeapLimit.h"

#include "BunClientData.h"
#include "BunProcess.h"
#include "BunString.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/MarkedSpaceInlines.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/RAMSize.h>

extern "C" void WebWorker__endForHeapSizeLimit(void* bunVM);

namespace Bun {

using namespace JSC;

// As in V8, the flags are for the whole process and win over the limits of a Worker.
static size_t maxOldGenerationSizeFromFlags = 0;
static size_t maxYoungGenerationSizeFromFlags = 0;

static size_t megabytesToBytes(double megabytes)
{
    return megabytes > 0 ? clampTo<size_t>(megabytes * MB, 0, std::numeric_limits<size_t>::max() / 4) : 0;
}

extern "C" void Bun__setHeapLimitFlags(double maxOldSpaceSize, double maxOldSpaceSizePercentage, double maxSemiSpaceSize, double maxHeapSize)
{
    if (maxOldSpaceSizePercentage > 0)
        maxOldSpaceSize = std::floor(WTF::ramSize() / MB * maxOldSpaceSizePercentage / 100);
    maxYoungGenerationSizeFromFlags = megabytesToBytes(maxSemiSpaceSize * 3);
    maxOldGenerationSizeFromFlags = megabytesToBytes(maxOldSpaceSize);
    if (size_t heapSize = megabytesToBytes(maxHeapSize)) {
        if (!maxOldGenerationSizeFromFlags)
            maxOldGenerationSizeFromFlags = std::max<size_t>(heapSize - std::min(heapSize, maxYoungGenerationSizeFromFlags), MB);
        else if (!maxYoungGenerationSizeFromFlags && heapSize > maxOldGenerationSizeFromFlags)
            maxYoungGenerationSizeFromFlags = heapSize - maxOldGenerationSizeFromFlags;
    }
}

static void didReachHeapSizeLimit(VM&);

static NEVER_INLINE void setHeapSizeLimit(VM& vm, size_t maxOldGenerationSize)
{
    BUN_REMOVABLE_DEFINITION(Worker, setHeapSizeLimit);
    BUN_REMOVABLE_DEFINITION(NodeOptions, setHeapSizeLimit);
    BUN_REMOVABLE_DEFINITION(NodeV8, setHeapSizeLimit);
    size_t maxYoungGenerationSize = WebCore::clientData(vm)->heapLimit.maxYoungGenerationSize;
    vm.heap.setSizeLimit(maxOldGenerationSize, maxYoungGenerationSize ? maxYoungGenerationSize : std::numeric_limits<size_t>::max(), didReachHeapSizeLimit);
}

static bool isExternalStringInNode(VM& vm, StringImpl& impl)
{
    auto& owner = impl.isSubString() ? **reinterpret_cast<StringImpl**>(reinterpret_cast<uint8_t*>(&impl) + StringImpl::headerSize<StringImpl*>()) : impl;
    // Compiled code has the engine decode a Buffer, into a string like any other.
    return (owner.isExternal() || vm.hasCompiledCode()) && owner.length() > externalStringThreshold;
}

static size_t allowanceForExternalStrings(VM& vm, NOESCAPE const auto& forEachString)
{
    size_t bytes = 0;
    forEachString([&](HeapCell* cell, HeapCell::Kind) {
        if (StringImpl* impl = static_cast<JSString*>(cell)->tryGetValueImpl(); impl && isExternalStringInNode(vm, *impl))
            bytes += impl->costDuringGC();
        return IterationStatus::Continue;
    });
    // The engine calls back at 31/32 of its limit.
    return bytes + bytes / 31;
}

static bool isNearHeapSizeLimit(VM& vm, size_t limit)
{
    return vm.heap.bytesCountedTowardSizeLimit() > limit - limit / 32;
}

class AllowanceObserver final : public HeapObserver {
public:
    explicit AllowanceObserver(VM& vm)
        : m_vm(vm)
    {
        m_vm.heap.addObserver(this);
    }

    ~AllowanceObserver() final
    {
        m_vm.heap.removeObserver(this);
    }

private:
    void willGarbageCollect() final {}

    // With the mutator stopped. The limit of the engine cannot change here.
    void didGarbageCollect(CollectionScope scope) final
    {
        auto& state = WebCore::clientData(m_vm)->heapLimit;
        if (scope != CollectionScope::Full || !state.allowanceForExternalStrings)
            return;
        size_t allowance = allowanceForExternalStrings(m_vm, [&](const auto& add) {
            m_vm.heap.stringSpace.forEachMarkedCell(add);
            m_vm.heap.ropeStringSpace.forEachMarkedCell(add);
        });
        size_t limitWithoutAllowance = m_vm.heap.sizeLimit() - state.allowanceForExternalStrings;
        if (allowance + limitWithoutAllowance / 4 >= state.allowanceForExternalStrings)
            return;
        bool endsExecution = state.endsExecution && !state.heapSnapshot.filesLeft && !state.heapProfile.filesLeft && isNearHeapSizeLimit(m_vm, limitWithoutAllowance + allowance);
        state.observerResult = endsExecution ? HeapLimitState::ObserverResult::AboveLimit : HeapLimitState::ObserverResult::ExternalStringsFreed;
        m_vm.notifyNeedShellTimeoutCheck();
    }

    VM& m_vm;
};

__attribute__((minsize)) static void endExecution(VM& vm)
{
    auto* clientData = WebCore::clientData(vm);
    if (clientData->isWorkerVM())
        WebWorker__endForHeapSizeLimit(clientData->bunVM);
    else
        abortForHeapSizeLimit(defaultGlobalObject());
}

static bool updateAllowance(VM& vm)
{
    auto& state = WebCore::clientData(vm)->heapLimit;
    size_t allowance = allowanceForExternalStrings(vm, [&](const auto& add) {
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.stringSpace.forEachLiveCell(add);
        vm.heap.ropeStringSpace.forEachLiveCell(add);
    });
    if (allowance == state.allowanceForExternalStrings)
        return false;
    // In this order: the first waits for a collection to end, whose observer reads both.
    setHeapSizeLimit(vm, vm.heap.sizeLimit() + allowance - state.allowanceForExternalStrings);
    state.allowanceForExternalStrings = allowance;
    if (!state.allowanceObserver)
        state.allowanceObserver = makeUniqueWithoutFastMallocCheck<AllowanceObserver>(vm);
    return true;
}

// Wherever native code checks for an exception, which is no place to wait for the collector.
void interruptForHeapSizeLimit(VM& vm)
{
    if (!vm.isEntered())
        return;
    switch (WebCore::clientData(vm)->heapLimit.observerResult.exchange(HeapLimitState::ObserverResult::None)) {
    case HeapLimitState::ObserverResult::None:
        return;
    case HeapLimitState::ObserverResult::ExternalStringsFreed:
        defaultGlobalObject()->scriptExecutionContext()->postTask([](WebCore::ScriptExecutionContext& context) {
            if (context.globalObject()->vm().heap.sizeLimit())
                updateAllowance(context.globalObject()->vm());
        });
        return;
    case HeapLimitState::ObserverResult::AboveLimit:
        return endExecution(vm);
    }
}

__attribute__((minsize)) static void didReachHeapSizeLimit(VM& vm)
{
    auto& state = WebCore::clientData(vm)->heapLimit;
    auto* globalObject = defaultGlobalObject();

    if (updateAllowance(vm) && !isNearHeapSizeLimit(vm, vm.heap.sizeLimit()))
        return;

    // A loop of optimized WebAssembly gets here with collection deferred: the files wait for the next limit.
    bool canCollect = !vm.heap.isDeferred();
    if ((state.heapSnapshot.filesLeft || state.heapProfile.filesLeft) && (canCollect || !state.endsExecution)) {
        size_t limit = vm.heap.sizeLimit();
        setHeapSizeLimit(vm, limit + std::max(state.maxYoungGenerationSize, limit / 4));
        if (!canCollect)
            return;
        for (auto* diagnostic : { &state.heapSnapshot, &state.heapProfile }) {
            if (diagnostic->filesLeft)
                diagnostic->filesLeft = diagnostic->write(globalObject, diagnostic->directory) ? diagnostic->filesLeft - 1 : 0;
        }
        return;
    }
    if (!state.endsExecution) {
        setHeapSizeLimit(vm, 0);
        state.allowanceForExternalStrings = 0;
        return;
    }
    endExecution(vm);
}

void applyResourceLimits(VM& vm, const WorkerResourceLimits& limits)
{
    if (size_t stackSize = megabytesToBytes(limits.stackSize)) {
        constexpr size_t nodeStackBufferSize = 192 * KB;
        vm.setMaxStackUsage(std::max(stackSize, nodeStackBufferSize) - nodeStackBufferSize + Options::softReservedZoneSize());
    }

    size_t maxOldGenerationSize = maxOldGenerationSizeFromFlags ? maxOldGenerationSizeFromFlags : megabytesToBytes(limits.maxOldGenerationSize);
    size_t maxYoungGenerationSize = maxYoungGenerationSizeFromFlags ? maxYoungGenerationSizeFromFlags : megabytesToBytes(limits.maxYoungGenerationSize);
    if (!maxOldGenerationSize && !maxYoungGenerationSize) [[likely]]
        return;
    WebCore::clientData(vm)->heapLimit.maxYoungGenerationSize = maxYoungGenerationSize;
    setHeapSizeLimit(vm, maxOldGenerationSize ? maxOldGenerationSize : WTF::ramSize());
}

extern "C" void Bun__applyResourceLimits(JSGlobalObject* globalObject, const WorkerResourceLimits* limits)
{
    applyResourceLimits(globalObject->vm(), *limits);
}

void ensureHeapHasSizeLimit(VM& vm)
{
    if (vm.heap.sizeLimit())
        return;
    WebCore::clientData(vm)->heapLimit.endsExecution = false;
    // V8's default.
    setHeapSizeLimit(vm, std::min<size_t>(WTF::ramSize() / 4, 4ull * GB));
}

size_t heapSizeLimit(VM& vm)
{
    size_t limit = vm.heap.sizeLimit();
    auto& state = WebCore::clientData(vm)->heapLimit;
    return limit ? limit - state.allowanceForExternalStrings + state.maxYoungGenerationSize : 0;
}

} // namespace Bun
