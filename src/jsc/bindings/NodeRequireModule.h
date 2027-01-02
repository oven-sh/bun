#pragma once

#include "root.h"
#include "NodeCommandLine.h"
#include <JavaScriptCore/Strong.h>

// The flags of Node.js about require() of ES modules.

extern "C" uint8_t Bun__Node__RequireModule;
extern "C" uint8_t Bun__Node__TraceRequireModule;

namespace JSC {
class JSModuleLoader;
class JSModuleRecord;
}

namespace Zig {
class GlobalObject;
}

namespace Bun {

class JSCommonJSModule;
class JSModuleGraph;

enum class RequireModule : uint8_t {
    Default,
    LikeNode,
    Disabled,
};

inline RequireModule requireModuleMode() { return static_cast<RequireModule>(Bun__Node__RequireModule); }
inline bool checksRequiredESModules() { return Bun__Node__RequireModule || Bun__Node__TraceRequireModule || Bun__pretendsToBeNode; }

// What the check of a graph has parsed, until the load that follows fetches it. In the registry these would load
// ahead of the CommonJS modules of the graph, whose require() of them then finds a load that it cannot finish.
class ParsedModules {
    WTF_MAKE_NONCOPYABLE(ParsedModules);

public:
    explicit ParsedModules(Zig::GlobalObject*);
    ~ParsedModules();
    void add(JSC::JSModuleLoader*, const String& key, JSC::JSModuleRecord*);
    JSC::JSModuleRecord* find(JSC::JSModuleLoader*, const String& key) const;
    JSC::JSModuleRecord* take(JSC::JSModuleLoader*, const String& key);

private:
    Zig::GlobalObject* m_globalObject;
    ParsedModules* m_outer;
    JSC::JSModuleLoader* m_loader { nullptr };
    HashMap<String, JSC::Strong<JSC::JSModuleRecord>> m_records;
};

// These throw what Node.js throws.
void willRequireWithESMDisabled(Zig::GlobalObject*, const String& key, const String& referrer);
void willRequireESModule(Zig::GlobalObject*, JSC::JSModuleLoader*, const JSC::Identifier& key, JSCommonJSModule* requirer, ParsedModules&);
void didFindESModuleInRequireCache(Zig::GlobalObject*, JSCommonJSModule*);

// Adds "in ES module scope" to what a required ES module threw.
void explainMissingCommonJSGlobal(Zig::GlobalObject*, JSC::ErrorInstance*);

// The value that both import and require() give.
JSC::JSValue shareImportedJSONWithRequire(Zig::GlobalObject*, JSModuleGraph*, const String& key, JSC::JSValue parsed);

JSC::JSValue loadWithRelativeResolveCache(Zig::GlobalObject*, JSC::JSValue require, JSC::JSValue request, JSC::JSValue parent);

// Returns the referrer, which is in the working directory if there is none.
WTF::URL prepareVMDefaultLoaderImport(Zig::GlobalObject*, const WTF::URL& referrer);

// Until the module has loaded, a read of what it does not export yet warns.
void didRequireInCycle(Zig::GlobalObject*, JSCommonJSModule*);
void didLoadModuleInCycle(Zig::GlobalObject*, JSCommonJSModule*);

// Adds the names that only the text of a CommonJS module has.
void addStaticExportNames(Zig::GlobalObject*, WTF::String path, const JSC::SourceCode& loaded, JSC::JSValue exports, WTF::Vector<JSC::Identifier, 4>& names, JSC::MarkedArgumentBuffer& values);

// False if a hook or a plugin may supply the text of a module.
bool loadsTextFromDisk(Zig::GlobalObject*);

void throwIfUnknownDataURLFormat(Zig::GlobalObject*, const WTF::String& url);

// Undefined leaves the request to the resolver.
JSC::JSValue resolveImportMetaAsNode(Zig::GlobalObject*, const WTF::String& specifier, const WTF::String& url, JSC::JSValue parent);

// --pending-deprecation
void emitModuleParentDeprecationWarning(Zig::GlobalObject*);

} // namespace Bun
