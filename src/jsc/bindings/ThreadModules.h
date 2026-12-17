#pragma once

#include "root.h"
#include <JavaScriptCore/ScriptFetchParameters.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/Lock.h>
#include <wtf/ScopedLambda.h>
#include <wtf/ThreadSafeRefCounted.h>

namespace Zig {
class GlobalObject;
}

// The copies of modules that a Thread loads for itself, in a program that runs from source. docs/runtime/threads.mdx has the
// rule, which the compiler follows too. Each Thread's are in a JSModuleGraph. All of this is for threadsEnabled() only.
namespace Bun {

class JSModuleGraph;

// Its answers do not change, so that a Thread gets the same module each time it asks.
struct FilesOfApp : ThreadSafeRefCounted<FilesOfApp> {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(FilesOfApp);

    WTF::String packageRoot;
    // The entry point and the preloads.
    WTF::Vector<WTF::String> roots;
    // The files of the app that those load at their top level, directly or not. Set when a Thread first loads a file of the app.
    WTF::HashSet<WTF::String> shared;
    std::atomic<bool> hasShared { false };
};

// Made before the realm runs any code, and not at all in an executable.
struct ThreadModulesState {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(ThreadModulesState);

    // These are under the ModuleLocker.
    WTF::String entryPoint;
    WTF::Vector<WTF::String> preloads;
    RefPtr<FilesOfApp> files;
    unsigned version { 0 };

    WTF::Lock lock;
    WTF::HashMap<WTF::String, WTF::String> packageRootOfFolder WTF_GUARDED_BY_LOCK(lock);
    WTF::HashSet<WTF::String> copiedFilesOfPackages WTF_GUARDED_BY_LOCK(lock);
};

enum class IsPreload : bool {
    No,
    Yes,
};
void willLoadEntryPointWithThreads(Zig::GlobalObject*, const WTF::String& key, IsPreload);

// Where the running require() or import() of `key` loads. `graph` is that of the file that asks. Null is the shared one.
JSModuleGraph* moduleGraphForLoad(Zig::GlobalObject*, JSModuleGraph*, const WTF::String& requester, const WTF::String& key, const WTF::String& typeAttribute);
// The running Thread's, if it has one.
JSModuleGraph* moduleGraphOfCurrentThread(Zig::GlobalObject*);
// The graph whose modules `require.cache` of the shared file lists.
JSModuleGraph* moduleGraphForRequireCache(Zig::GlobalObject*, const WTF::String& requester);
// The graph of the code that has called the running host function, if that is a Thread's copy.
JSModuleGraph* moduleGraphOfCallingCopy(JSC::VM&);

// Calls `run`, the top-level code of a module. The copies of a file in node_modules take turns, because packages such as
// graceful-fs patch built-ins while they load.
JSC::JSValue runModuleInItsTurn(Zig::GlobalObject*, JSModuleGraph*, JSC::JSValue key, const WTF::ScopedLambda<JSC::JSValue()>& run);

WTF::String typeAttributeOf(const JSC::ScriptFetchParameters*);

} // namespace Bun
