#pragma once

#include "root.h"

#include <JavaScriptCore/HeapObserver.h>

namespace Zig {
class GlobalObject;
}

namespace Bun {

// `resourceLimits` of a node:worker_threads Worker, in megabytes. What is not above zero is not set.
struct WorkerResourceLimits {
    double maxOldGenerationSize { 0 };
    double maxYoungGenerationSize { 0 };
    double stackSize { 0 };
};

struct HeapLimitState {
    // How far the engine's limit has been raised.
    size_t allowanceForExternalStrings { 0 };
    // The engine has no callback for collected strings.
    std::unique_ptr<JSC::HeapObserver> allowanceObserver;
    enum class ObserverResult : uint8_t { None,
        ExternalStringsFreed,
        AboveLimit };
    std::atomic<ObserverResult> observerResult { ObserverResult::None };
    size_t maxYoungGenerationSize { 0 };
    // False for a limit that is only there for the diagnostics.
    bool endsExecution { true };

    struct Diagnostic {
        uint32_t filesLeft { 0 };
        WTF::String directory;
        bool (*write)(Zig::GlobalObject*, const WTF::String& directory) { nullptr };
    };
    Diagnostic heapSnapshot;
    Diagnostic heapProfile;
};

void applyResourceLimits(JSC::VM&, const WorkerResourceLimits&);
void ensureHeapHasSizeLimit(JSC::VM&);
void interruptForHeapSizeLimit(JSC::VM&);
// V8's heap_size_limit, or zero.
size_t heapSizeLimit(JSC::VM&);

} // namespace Bun
