#pragma once

#include "root.h"

#include "BunClientData.h"
#include "BunSecureContextCache.h"
#include "SharedStandardOutput.h"
#include <JavaScriptCore/Strong.h>

extern "C" uint32_t Bun__JSThreads__currentSeat();
extern "C" void Bun__JSThreads__willUseEventLoop();

namespace Bun {

// With threads: what a thread uses in place of a member of a Zig::GlobalObject that another thread made.
struct BindingsOfThread {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(BindingsOfThread);

    static BindingsOfThread& of(JSC::VM& vm)
    {
        auto& bindings = WebCore::clientData(vm)->bindingsOfThread;
        if (!bindings)
            bindings = makeUnique<BindingsOfThread>();
        return *bindings;
    }

    // The Threads that share a VM each have an event loop.
    struct OfEventLoop {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(OfEventLoop);

        JSC::Strong<JSC::JSObject> subtleCrypto;
        std::array<Deque<UnsettledOutput>, 2> unsettledOutput; // Of stdout and of stderr.
    };

    static OfEventLoop& ofEventLoop(JSC::VM& vm)
    {
        uint32_t seat = Bun__JSThreads__currentSeat();
        auto& all = of(vm).ofEventLoops;
        while (all.size() <= seat)
            all.append(nullptr);
        if (!all[seat])
            all[seat] = makeUnique<OfEventLoop>();
        return *all[seat];
    }

    Vector<std::unique_ptr<OfEventLoop>> ofEventLoops;
    // A WeakMap, for standInOnThisThread().
    JSC::Strong<JSC::JSObject> standIns;
    // WeakMaps, for Bindgen/OwningThread.cpp.
    JSC::Strong<JSC::JSObject> standInsOfClasses;
    JSC::Strong<JSC::JSObject> standInsOfSignals;
    // A WeakMap. The mailbox that takes a rejection to another Thread of this VM holds only the promise.
    JSC::Strong<JSC::JSObject> asyncContextsOfRejections;
    std::unique_ptr<SecureContextCache> secureContextCache;
    Vector<JSC::JSGlobalObject*> realmsInPrepareStackTrace;
};

} // namespace Bun
