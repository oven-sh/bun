#pragma once

#include "root.h"

#include "BunClientData.h"
#include "BunSecureContextCache.h"
#include "SharedStandardOutput.h"
#include <JavaScriptCore/Strong.h>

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

    JSC::Strong<JSC::JSObject> subtleCrypto;
    // A WeakMap, for standInOnThisThread().
    JSC::Strong<JSC::JSObject> standIns;
    JSC::Strong<JSC::JSObject> standInsOfClasses; // Bindgen/OwningThread.cpp
    std::unique_ptr<SecureContextCache> secureContextCache;
    std::array<Deque<UnsettledOutput>, 2> unsettledOutput; // Of stdout and of stderr.
    bool isInsideErrorPrepareStackTraceCallback { false };
};

} // namespace Bun
