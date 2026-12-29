#include "root.h"

#include "BunHeapSampler.h"

#include "BunCPUProfiler.h"
#include "BunClientData.h"
#include "BunString.h"
#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/CodeBlockSet.h>
#include <JavaScriptCore/FunctionExecutable.h>
#include <JavaScriptCore/GCActivityCallback.h>
#include <JavaScriptCore/InlineCallFrame.h>
#include <JavaScriptCore/SourceProvider.h>
#include <wtf/StackPointer.h>
#include <wtf/text/StringBuilder.h>

namespace Bun {
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

using namespace JSC;

// The heap tells its eden activity callback of each block that an allocator has filled and of each large allocation, on the stack of the code that allocates. This one paces collections like EdenGCActivityCallback (whose hooks are final) and charges the bytes to that stack.
class HeapSampler final : public GCActivityCallback {
public:
    HeapSampler(VM& vm, size_t interval, unsigned stackDepth)
        : GCActivityCallback(vm.heap, Synchronousness::Async)
        , m_vm(vm)
        , m_previousCallback(vm.heap.edenActivityCallback())
        , m_interval(interval)
        , m_stackDepth(stackDepth)
    {
        m_nodes.append({ .name = "(root)"_s });
        setEnabled(m_previousCallback && m_previousCallback->isEnabled());
    }

    void uninstall()
    {
        cancel();
        if (m_previousCallback)
            m_previousCallback->setEnabled(isEnabled());
        m_vm.heap.setEdenActivityCallback(WTF::move(m_previousCallback));
    }

    String toJSON() const
    {
        StringBuilder json;
        json.append("{\"samples\":["_s);
        for (size_t i = 0; i < m_samples.size(); i++) {
            auto& sample = m_samples[i];
            // A sample is a run of bytes, not a cell that could be seen to die.
            json.append(i ? ","_s : ""_s, "{\"size\":"_s, sample.size, ",\"objectSize\":"_s, sample.size, ",\"objectCount\":1,\"nodeId\":"_s, sample.node + 1, ",\"ordinal\":"_s, i + 1, ",\"isLive\":true}"_s);
        }
        json.append("],\"head\":"_s);

        // Not recursive: `stackDepth` is the caller's choice.
        Vector<std::pair<unsigned, size_t>> path;
        appendNodeHeader(json, 0);
        path.append({ 0, 0 });
        while (!path.isEmpty()) {
            auto& [node, nextChild] = path.last();
            if (nextChild == m_nodes[node].children.size()) {
                json.append("]}"_s);
                path.removeLast();
                continue;
            }
            if (nextChild)
                json.append(',');
            unsigned child = m_nodes[node].children[nextChild++];
            appendNodeHeader(json, child);
            path.append({ child, 0 });
        }
        json.append('}');
        return json.toString();
    }

private:
    struct Node {
        String name;
        RefPtr<JSC::SourceProvider> provider {};
        unsigned startOffset { 0 };
        LineColumn start {};
        size_t selfSize { 0 };
        size_t selfCount { 0 };
        Vector<unsigned> children {};
    };

    struct Sample {
        size_t size;
        unsigned node;
    };

    static constexpr size_t maximumSampleCount = 1 << 20;

    void doCollection(VM& vm) final
    {
        setDidGCRecently(false);
        vm.heap.collect(m_synchronousness, CollectionScope::Eden);
    }

    Seconds lastGCLength(Heap& heap) final { return heap.lastEdenGCLength(); }

    // With a rate of 1, gcTimeSlice() is given the bytes allocated in this cycle.
    double deathRate(Heap&) final { return 1; }

    double gcTimeSlice(size_t bytesThisCycle) final
    {
        m_unsampledBytes += bytesThisCycle >= m_bytesThisCycle ? bytesThisCycle - m_bytesThisCycle : bytesThisCycle;
        // The first report counts what was allocated before sampling began.
        if (!m_bytesThisCycle)
            m_unsampledBytes = 0;
        m_bytesThisCycle = bytesThisCycle;
        if (m_unsampledBytes >= m_interval && m_vm.currentThreadIsHoldingAPILock())
            sample(std::exchange(m_unsampledBytes, 0));

        double before = m_vm.heap.sizeBeforeLastEdenCollection();
        double after = m_vm.heap.sizeAfterLastEdenCollection();
        double deathRate = before ? std::max(before - after, 0.0) / before : 1;
        return std::min(bytesThisCycle * deathRate / MB * Options::percentCPUPerMBForEdenTimer(), Options::collectionTimerMaxPercentCPU());
    }

    // An allocation that defers the collector can leave topCallFrame stale, so, like SamplingProfiler, this trusts no word that it reads off the stack.
    SUPPRESS_ASAN void captureStack(Vector<ScriptExecutable*, 16>& stack)
    {
        auto& codeBlocks = m_vm.heap.codeBlockSet();
        Locker locker { codeBlocks.getLock() };
        void* last = static_cast<Register*>(Thread::currentSingleton().stack().origin()) - CallFrame::headerSizeInRegisters;
        void* previous = currentStackPointer();
        EntryFrame* entryFrame = m_vm.topEntryFrame;
        for (CallFrame* frame = m_vm.topCallFrame; stack.size() < m_stackDepth; frame = frame->unsafeCallerFrame(entryFrame)) {
            if (static_cast<void*>(frame) <= previous || static_cast<void*>(frame) > last || std::bit_cast<uintptr_t>(frame) % sizeof(Register))
                return;
            previous = frame;
            CodeBlock* codeBlock = frame->unsafeCodeBlock();
            if (!codeBlock || frame->unsafeCallee().isNativeCallee())
                continue;
            if (!codeBlocks.contains(locker, codeBlock) || codeBlock->isPendingDestruction())
                return;
            CallSiteIndex callSite = frame->unsafeCallSiteIndex();
            if (codeBlock->isJettisoned() || !codeBlock->canGetCodeOrigin(callSite)) {
                stack.append(codeBlock->ownerExecutable());
                continue;
            }
            codeBlock->codeOrigin(callSite).walkUpInlineStack([&](const CodeOrigin& codeOrigin) {
                auto* inlined = codeOrigin.inlineCallFrame();
                if (stack.size() < m_stackDepth)
                    stack.append(inlined ? inlined->baselineCodeBlock->ownerExecutable() : codeBlock->ownerExecutable());
            });
        }
    }

    // Inside of an allocation: it must not touch the JS heap.
    void sample(size_t size)
    {
        Vector<ScriptExecutable*, 16> stack;
        if (m_vm.entryScope)
            captureStack(stack);

        unsigned node = 0;
        for (auto* executable : stack | std::views::reverse)
            node = findOrCreateChild(node, executable);
        if (stack.isEmpty())
            node = findOrCreateChild(node, nullptr);

        m_nodes[node].selfSize += size;
        m_nodes[node].selfCount++;
        if (m_samples.size() < maximumSampleCount)
            m_samples.append({ size, node });
    }

    unsigned findOrCreateChild(unsigned parent, ScriptExecutable* executable)
    {
        JSC::SourceProvider* provider = executable ? executable->source().provider() : nullptr;
        unsigned startOffset = executable ? executable->source().startOffset() : 0;
        for (unsigned child : m_nodes[parent].children) {
            if (m_nodes[child].provider == provider && m_nodes[child].startOffset == startOffset)
                return child;
        }

        Node node { .name = executable ? emptyString() : String("(program)"_s), .provider = provider, .startOffset = startOffset };
        if (executable) {
            node.start = { static_cast<unsigned>(executable->firstLine()), executable->startColumn() };
            if (auto* function = dynamicDowncast<FunctionExecutable>(executable))
                node.name = function->ecmaName().string();
        }
        unsigned child = m_nodes.size();
        m_nodes.append(WTF::move(node));
        m_nodes[parent].children.append(child);
        return child;
    }

    void appendNodeHeader(StringBuilder& json, unsigned index) const
    {
        auto& node = m_nodes[index];
        String url = emptyString();
        LineColumn start = node.start;
        if (node.provider) {
            url = node.provider->sourceURL();
            if (auto& remap = m_vm.computeLineColumnWithSourcemap())
                remap(m_vm, node.provider.get(), start, url);
            normalizeURL(url);
        }
        json.append("{\"selfSize\":"_s, node.selfSize, ",\"selfCount\":"_s, node.selfCount, ",\"id\":"_s, index + 1,
            ",\"callFrame\":{\"scriptId\":"_s, node.provider ? node.provider->asID() : 0,
            ",\"lineNumber\":"_s, static_cast<int64_t>(start.line) - 1, ",\"columnNumber\":"_s, static_cast<int64_t>(start.column) - 1, ",\"functionName\":"_s);
        json.appendQuotedJSONString(node.name);
        json.append(",\"url\":"_s);
        json.appendQuotedJSONString(url);
        json.append("},\"children\":["_s);
    }

    VM& m_vm;
    RefPtr<GCActivityCallback> m_previousCallback;
    size_t m_interval;
    unsigned m_stackDepth;
    size_t m_bytesThisCycle { 0 };
    size_t m_unsampledBytes { 0 };
    Vector<Node> m_nodes;
    Vector<Sample> m_samples;
};

static HeapSampler* activeHeapSampler(VM& vm)
{
    return WebCore::clientData(vm)->isSamplingHeap ? static_cast<HeapSampler*>(vm.heap.edenActivityCallback()) : nullptr;
}

bool startSamplingHeap(VM& vm, size_t intervalBytes, unsigned stackDepth)
{
    if (activeHeapSampler(vm))
        return false;
    JSLockHolder lock(vm);
    vm.heap.setEdenActivityCallback(adoptRef(new HeapSampler(vm, intervalBytes, stackDepth)));
    WebCore::clientData(vm)->isSamplingHeap = true;
    return true;
}

String samplingHeapProfile(VM& vm)
{
    JSLockHolder lock(vm);
    auto* sampler = activeHeapSampler(vm);
    return sampler ? sampler->toJSON() : String();
}

void stopSamplingHeap(VM& vm)
{
    JSLockHolder lock(vm);
    if (RefPtr sampler = activeHeapSampler(vm)) {
        WebCore::clientData(vm)->isSamplingHeap = false;
        sampler->uninstall();
    }
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionStartSamplingHeap, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (!callFrame->argument(0).isNumber() || !callFrame->argument(1).isNumber())
        return JSValue::encode(jsBoolean(false));
    size_t interval = clampTo<size_t>(callFrame->argument(0).asNumber());
    unsigned stackDepth = clampTo<unsigned>(callFrame->argument(1).asNumber());
    return JSValue::encode(jsBoolean(startSamplingHeap(JSC::getVM(globalObject), interval, stackDepth)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionGetSamplingHeapProfile, (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    String profile = samplingHeapProfile(vm);
    return JSValue::encode(profile.isNull() ? jsUndefined() : jsString(vm, profile.impl()));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionStopSamplingHeap, (JSGlobalObject * globalObject, CallFrame*))
{
    stopSamplingHeap(JSC::getVM(globalObject));
    return JSValue::encode(jsUndefined());
}

#pragma clang attribute pop
} // namespace Bun

extern "C" bool Bun__startSamplingHeap(JSC::VM* vm, size_t intervalBytes, unsigned stackDepth)
{
    return Bun::startSamplingHeap(*vm, intervalBytes, stackDepth);
}

extern "C" BunString Bun__stopSamplingHeap(JSC::VM* vm)
{
    WTF::String profile = Bun::samplingHeapProfile(*vm);
    Bun::stopSamplingHeap(*vm);
    return Bun::toStringRef(profile).leak();
}
