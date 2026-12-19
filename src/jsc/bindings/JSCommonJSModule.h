#pragma once
#include "root.h"

#include "JavaScriptCore/JSGlobalObject.h"
#include "JavaScriptCore/JSString.h"
#include "headers-handwritten.h"
#include "wtf/NakedPtr.h"
#include "BunClientData.h"

namespace Zig {
class GlobalObject;
}
namespace JSC {
class SourceCode;
class JSSourceCode;
class ProgramExecutable;
class AbstractModuleRecord;
}

namespace Bun {
class JSModuleGraph;

using namespace JSC;

// What `require("module").wrapper` reports and every CommonJS module body is wrapped in unless that is overridden.
static constexpr ASCIILiteral commonJSDefaultWrapperStart = "(function(exports,require,module,__filename,__dirname){"_s;
static constexpr ASCIILiteral commonJSDefaultWrapperEnd = "})"_s;

JSC_DECLARE_HOST_FUNCTION(jsFunctionCreateCommonJSModule);
JSC_DECLARE_HOST_FUNCTION(jsFunctionEvaluateCommonJSModule);
JSC_DECLARE_HOST_FUNCTION(jsFunctionRequireCommonJS);
JSC_DECLARE_HOST_FUNCTION(jsFunctionRequireNativeModule);
JSC_DECLARE_HOST_FUNCTION(functionJSCommonJSModule_compile);
JSC_DECLARE_HOST_FUNCTION(jsFunctionRequireTestModule);

void populateESMExports(
    JSC::JSGlobalObject* globalObject,
    JSC::JSValue result,
    WTF::Vector<JSC::Identifier, 4>& exportNames,
    JSC::MarkedArgumentBuffer& exportValues,
    bool ignoreESModuleAnnotation,
    // See SyntheticSourceProvider::createWithLazyExports.
    bool mayBeLazy = false);

// Node's relativeResolveCache, but only for what a module asks for more than once.
struct RepeatedRequests {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(RepeatedRequests);

    struct Entry {
        WTF::String from;
        JSC::Weak<JSString> key;
        JSC::Weak<JSCommonJSModule> module;
    };
    WTF::HashMap<WTF::String, Entry> entries;
    uint32_t seenRequireCacheDeletions { 0 };
};

class JSCommonJSModule final : public JSC::JSDestructibleObject {
public:
    using Base = JSC::JSDestructibleObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    // `module.id` Initialized eagerly; can be overridden.
    mutable JSC::WriteBarrier<JSString> m_id;
    // Initialized eagerly; can be overridden.
    mutable JSC::WriteBarrier<Unknown> m_filename;
    // Initialized eagerly; can be overridden.
    mutable JSC::WriteBarrier<JSString> m_dirname;
    // Initialized lazily; can be overridden.
    mutable JSC::WriteBarrier<Unknown> m_paths;
    // Children must always be tracked in case the script decides to access
    // `module.children`. In that case, all children may also need their
    // children fields to exist, recursively. To avoid allocating a *JSArray for
    // each module, the children array is constructed internally as a
    // Vector of pointers, one per child (see addChild). createChildrenArray moves them
    // into a JSArray on the first read of `module.children`, or when a child arrives that is not a JSCommonJSModule.
    // `m_childrenValue` can be set to any value via the user-exposed setter,
    // but Bun does not test that behavior besides ensuring it does not crash.
    mutable JSC::WriteBarrier<Unknown> m_childrenValue;
    // This must be WriteBarrier<Unknown> to compile; always JSCommonJSModule
    WTF::Vector<WriteBarrier<Unknown>> m_children;

    // Visited by the GC. When the module is assigned a non-JSCommonJSModule
    // parent, it is assigned to this field.
    //
    //    module.parent = parent;
    //
    mutable JSC::WriteBarrier<Unknown> m_overriddenParent;
    // Not visited by the GC.
    // When the module is assigned a JSCommonJSModule parent, it is assigned to this field.
    // This is the normal state.
    JSC::Weak<JSCommonJSModule> m_parent {};
    // The filename of m_parent, whose object nothing may hold, e.g. the one behind the require() that jest.requireActual() calls.
    JSC::WriteBarrier<JSString> m_parentFilename;
    // `module.parent = 7`: from then on nobody asks the compiled program who required the file first.
    bool m_isParentStored { false };
    // Of the object that createRequire() has made: code of the executable called it. A loader that code from disk makes finds no file of the executable, whatever path it is given.
    bool isCreatedByImageCode { false };
    // What else is kept of a few of these objects lies in a record beside the cell.
    bool hasRecordBesideCell { false };
    // For an object that require() created for a compiled file: the parent's `children` already list it.
    bool isListedAsChild { false };
    // require() makes an object for a file of the executable at every call: the number of the file that was loaded into this one, where a requirer that is no file of the executable asked.
    uint32_t compiledModuleLoadedInto { noCompiledModule };
    // If compile is overridden, it is assigned to this field. The default
    // compile function is not stored here, but in
    mutable JSC::WriteBarrier<Unknown> m_overriddenCompile;
    // What the first import gets. Only as `node`.
    JSC::WriteBarrier<Unknown> m_exportsAtLoad;
    // The Bun.ModuleGraph the module belongs to (what loaded it, or the module that
    // required it, did): its require cache, its loader for require(esm), and the scope its
    // wrapper closes over are the graph's. Null: the global object's.
    JSC::WriteBarrier<JSModuleGraph> m_moduleGraph;

    // Where this module was last found in the m_children of any parent. Only a hint.
    uint16_t lastIndexAsChild { 0 };
    bool hasEvaluated : 1 { false };
    bool ignoreESModuleAnnotation : 1 { false };
    // False means no parent's m_children holds this module, so addChild need not search. Unlike isListedAsChild, it stays true once set.
    bool hasBeenAddedAsChild : 1 { false };
    // They are in JSVMClientData::repeatedRequests.
    bool hasRepeatedRequests : 1 { false };
    bool isExecuting : 1 { false };
    bool wasRequiredInCycle : 1 { false };
    bool isPreload : 1 { false };
    // require(file, { type }) has put data here in place of what the file exports. A later require() of the file gets it too, but an import() runs the file.
    bool holdsDataOfTypedRequire : 1 { false };
    // The code of the file has begun to run. `hasEvaluated` is also set for a module that only got its exports, and the program can write it: `module.loaded`.
    bool hasBegunToRun : 1 { false };
    // The code of the file is on the stack.
    bool isRunning : 1 { false };
    // An import has the file's source and runs this object, unless require() does so first.
    bool isAwaitedByImport : 1 { false };
    // Of the module object of a file of an ahead-of-time executable: the number of the file in the executable. Its `exports`, `parent` and `children` are the engine's to answer.
    static constexpr uint32_t noCompiledModule = UINT32_MAX;
    uint32_t compiledModule { noCompiledModule };
    // Of the object behind `import.meta.require` of an ES module of the executable: the number of that module. It is who asks through the object, and the engine lists what it has required.
    uint32_t requestingCompiledModule() const { return hasRecordBesideCell ? compiledModuleThatAsksByRecord() : noCompiledModule; }
    void setRequestingCompiledModule(uint32_t);
    bool areChildrenListedByEngine() const { return compiledModule != noCompiledModule || requestingCompiledModule() != noCompiledModule; }
    // Among the children of a requirer that is no file of the executable the first object of a file stays, and no other is listed.
    bool listsAsChild(JSCommonJSModule* loaded) { return loaded->compiledModuleLoadedInto == noCompiledModule || listsCompiledModuleAsChild(loaded->compiledModuleLoadedInto); }
    void forgetCompiledModulesAmongChildren();
    JSC::SourceCode sourceCode = JSC::SourceCode();

    static size_t estimatedSize(JSC::JSCell* cell, JSC::VM& vm);

    static void destroy(JSC::JSCell*);

private:
    uint32_t compiledModuleThatAsksByRecord() const;
    bool listsCompiledModuleAsChild(uint32_t);
    bool hasChild(JSCommonJSModule*) const;

public:
    ~JSCommonJSModule();

    void finishCreation(JSC::VM& vm, const JSC::SourceCode& sourceCode);

    void setParent(JSC::VM&, JSCommonJSModule*);
    void clearParent();
    JSValue parentFilename() const;

    static JSC::Structure* createStructure(JSC::JSGlobalObject* globalObject);

    void evaluate(Zig::GlobalObject* globalObject, const WTF::String& sourceURL, ResolvedSource& resolvedSource, bool isBuiltIn);
    void evaluate(Zig::GlobalObject* globalObject, Ref<JSC::SourceProvider>&& sourceProvider, bool ignoreESModuleAnnotation);
    // False if there is no such function, or the text cannot be had.
    bool callOverriddenCompileWithTextOfFile(Zig::GlobalObject*, const WTF::String& key, JSValue keyJSString, BunLoaderType);
    void evaluateWithPotentiallyOverriddenCompile(Zig::GlobalObject* globalObject, const WTF::String& sourceURL, JSValue keyJSString, ResolvedSource& resolvedSource);
    inline void evaluate(Zig::GlobalObject* globalObject, const WTF::String& sourceURL, ResolvedSource& resolvedSource)
    {
        return evaluate(globalObject, sourceURL, resolvedSource, false);
    }

    static JSCommonJSModule* create(JSC::VM& vm, JSC::Structure* structure,
        JSC::JSString* id,
        JSValue filename,
        JSC::JSString* dirname, const JSC::SourceCode& sourceCode, JSModuleGraph* = nullptr);

    static JSCommonJSModule* create(
        Zig::GlobalObject* globalObject,
        const WTF::String& key,
        JSValue exportsObject, bool hasEvaluated, JSValue parent);

    static JSCommonJSModule* create(
        Zig::GlobalObject* globalObject,
        JSC::JSString* key,
        JSValue exportsObject, bool hasEvaluated, JSValue parent);

    static JSObject* createBoundRequireFunction(VM& vm, JSGlobalObject* lexicalGlobalObject, const WTF::String& pathString, JSModuleGraph* = nullptr, JSCommonJSModule* requestingModule = nullptr);
    JSModuleGraph* moduleGraph() const { return m_moduleGraph.get(); }
    void setModuleGraph(JSC::VM&, JSModuleGraph*);

    void toSyntheticSource(JSC::JSGlobalObject* globalObject,
        const JSC::Identifier& moduleKey,
        Vector<JSC::Identifier, 4>& exportNames,
        JSC::MarkedArgumentBuffer& exportValues);

    JSValue exportsObject()
    {
        return this->get(globalObject(), JSC::PropertyName(WebCore::clientData(vm())->builtinNames().exportsPublicName()));
    }
    void setExportsObject(JSC::JSValue exportsObject);
    JSValue filename() { return m_filename.get(); }

    bool load(JSC::VM& vm, Zig::GlobalObject* globalObject);
    // The key in require.cache that `request` resolved to before, if the same module is still under it. Otherwise null.
    JSString* findRepeatedRequest(Zig::GlobalObject*, JSString* request, JSString* from);
    void didResolveRequest(Zig::GlobalObject*, JSString* request, JSString* from, JSString* key);
    void addChild(JSC::VM&, JSCommonJSModule* child);
    void createChildrenArray(JSC::JSGlobalObject*);

    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;

    static void analyzeHeap(JSCell*, JSC::HeapAnalyzer&);

    template<typename, SubspaceAccess mode>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<JSCommonJSModule, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForJSCommonJSModule, m_subspaceForJSCommonJSModule));
    }

    WTF::Vector<WTF::String> parentFilenames();

    JSCommonJSModule(JSC::VM& vm, JSC::Structure* structure, JSC::JSString* id, JSC::JSValue filename, JSC::JSString* dirname)
        : Base(vm, structure)
        , m_id(id, JSC::WriteBarrierEarlyInit)
        , m_filename(filename, JSC::WriteBarrierEarlyInit)
        , m_dirname(dirname, JSC::WriteBarrierEarlyInit)
    {
    }
};

JSC::Structure* createCommonJSModuleStructure(
    Zig::GlobalObject* globalObject);

// A `require.cache` object over `requireMap`: the global one, or a Bun.ModuleGraph's
// together with one of the graph's modules (whose loader's ES modules it also lists).
JSC::JSValue createRequireCacheObject(JSC::JSGlobalObject*, JSC::JSMap* requireMap, JSCommonJSModule* owner = nullptr);

// Returns `graph`'s `require.cache` object, created on first use, or the global object's if `graph` is null.
JSC::JSValue requireCacheOf(Zig::GlobalObject*, JSModuleGraph* graph, JSCommonJSModule* owner);

// `graph`: the Bun.ModuleGraph whose loader is importing the file (the module goes in
// its require cache), or null for the global object's loader.
std::optional<JSC::SourceCode> createCommonJSModule(
    Zig::GlobalObject* globalObject,
    JSModuleGraph* graph,
    JSC::JSString* specifierValue,
    ResolvedSource& source,
    bool isBuiltIn);

std::optional<JSC::SourceCode> createCommonJSModule(
    Zig::GlobalObject* globalObject,
    JSModuleGraph* graph,
    JSC::JSString* specifierValue,
    Ref<JSC::SourceProvider>&& provider,
    bool ignoreESModuleAnnotation);

inline std::optional<JSC::SourceCode> createCommonJSModule(
    Zig::GlobalObject* globalObject,
    JSModuleGraph* graph,
    JSC::JSString* specifierValue,
    ResolvedSource& source)
{
    return createCommonJSModule(globalObject, graph, specifierValue, source, false);
}

inline bool hasCommonJSExtension(WTF::StringView path)
{
    size_t length = path.length();
    if (length < 4)
        return false;
    // Every module that is loaded gets here, and memchr() is cheaper than StringView::find() for a path.
    if (path.is8Bit()) {
        auto characters = path.span8();
        if (auto* query = static_cast<const Latin1Character*>(memchr(characters.data(), '?', characters.size())))
            length = query - characters.data();
    } else
        length = std::min(path.find('?'), length);
    return length >= 4 && path[length - 4] == '.' && path[length - 3] == 'c' && (path[length - 2] == 'j' || path[length - 2] == 't') && path[length - 1] == 's';
}

// A .cjs or .cts file without exports is an ES module where it is imported, because its text decides. This says whether a require() has
// run the file before: then the import has nothing to run again.
bool hasRunAsCommonJS(Zig::GlobalObject*, JSC::JSModuleLoader*, const JSC::Identifier& key);
bool isRunningAsCommonJS(Zig::GlobalObject*, JSC::JSModuleLoader*, const JSC::Identifier& key);

class RequireResolveFunctionPrototype final : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;

    static RequireResolveFunctionPrototype* create(JSC::JSGlobalObject* globalObject);
    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject);

    DECLARE_INFO;

    RequireResolveFunctionPrototype(
        JSC::VM& vm,
        JSC::Structure* structure)
        : Base(vm, structure)
    {
    }

    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(RequireResolveFunctionPrototype, Base);
        return &vm.plainObjectSpace();
    }

    void finishCreation(JSC::VM& vm);
};

class RequireFunctionPrototype final : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;

    static RequireFunctionPrototype* create(JSC::JSGlobalObject* globalObject);
    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject);

    DECLARE_INFO;

    RequireFunctionPrototype(
        JSC::VM& vm,
        JSC::Structure* structure)
        : Base(vm, structure)
    {
    }

    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(RequireFunctionPrototype, Base);
        return &vm.plainObjectSpace();
    }

    void finishCreation(JSC::VM&);
};

} // namespace Bun
