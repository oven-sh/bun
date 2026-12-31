/**
 * How this works
 *
 * CommonJS modules are transpiled by Bun's transpiler to the following:
 *
 * (function (exports, require, module) { ... code })(exports, require, module)
 *
 * Then, at runtime, we create a JSCommonJSModule object.
 *
 * On this special object, we override the setter for the "exports" property in
 * a non-observable way using a CustomGetterSetter.
 *
 * When the setter is called, we set the internal "exports" property to the
 * value passed in and we also update the requireMap with the new value.
 *
 * After the CommonJS module is executed, we:
 * - Store the exports value in the requireMap (again)
 * - Loop through the keys of the exports object and re-export as ES Module
 *   named exports
 *
 * If an exception occurs, we remove the entry from the requireMap.
 *
 * How cyclical dependencies are handled:
 *
 * Before executing the CommonJS module, we set the exports object in the
 * requireMap to an empty object. When the CommonJS module is required again, we
 * return the exports object from the requireMap. The values should be in sync
 * while the module is being executed, unless module.exports is re-assigned to a
 * different value. In that case, it will have a stale value.
 */

#include "BunString.h"
#include "headers.h"

#include "JavaScriptCore/CallData.h"
#include "JavaScriptCore/Synchronousness.h"
#include "JavaScriptCore/JSCast.h"
#include <JavaScriptCore/JSMapInlines.h>
#include "root.h"
#include "JavaScriptCore/SourceCode.h"
#include "headers-handwritten.h"
#include "Path.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/OptionsList.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/ScriptExecutable.h>
#include <JavaScriptCore/SourceOrigin.h>
#include <JavaScriptCore/StackFrame.h>
#include <JavaScriptCore/StackVisitor.h>
#include "BunClientData.h"
#include "ObjectBindings.h"
#include "IsolatedModuleCache.h"
#include <JavaScriptCore/Identifier.h>
#include "ImportMetaObject.h"
#include "NodeModuleModule.h"
#include <JavaScriptCore/TypedArrayInlines.h>
#include <JavaScriptCore/PropertyNameArray.h>
#include <JavaScriptCore/JSWeakMap.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/JSWithScope.h>

#include <JavaScriptCore/DFGAbstractHeap.h>
#include <JavaScriptCore/Completion.h>
#include "ModuleLoader.h"
#include <JavaScriptCore/JSMap.h>

#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/GetterSetter.h>
#include "ZigSourceProvider.h"
#include <JavaScriptCore/FunctionPrototype.h>
#include "JSCommonJSModule.h"
#include <wtf/Scope.h>
#include "ModuleGraph.h"
#include "NodeAsyncHooks.h"
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSLexicalEnvironment.h>
#include <JavaScriptCore/FunctionCodeBlock.h>
#include <JavaScriptCore/WeakGCMapInlines.h>
#include <JavaScriptCore/JSModuleNamespaceObject.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/HeapAnalyzer.h>
#include "PathInlines.h"
#include "wtf/NakedPtr.h"
#include "wtf/URL.h"
#include "wtf/text/StringImpl.h"
#include "JSCommonJSExtensions.h"
#include <JavaScriptCore/ModuleThreads.h>
#include <JavaScriptCore/VMGroup.h>
#include "BunCompiledModules.h"

#include "ErrorCode.h"
#include "GeneratedJest.h"
#include "WebCoreJSBuiltins.h"
#if ENABLE(AOT)
#include <JavaScriptCore/AOTPropertyWalk.h>
#endif

#if ENABLE(AOT)
namespace Zig {
void noteOriginalUnderPreloadMock(GlobalObject*, const WTF::String& originalKey);
}
#endif

namespace Bun {
using namespace JSC;

static Identifier pathToClaim(JSGlobalObject* globalObject, JSModuleGraph* graph, const Identifier& key)
{
    return ModuleClaim::pathIn(globalObject->vm(), graph ? graph->loader()->moduleScope() : globalObject->globalScope(), key);
}

static NEVER_INLINE void claimPathWithThreads(JSGlobalObject* globalObject, JSModuleGraph* graph, ModuleClaim& claim, JSValue path)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    Identifier key = path.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    RELEASE_AND_RETURN(scope, claim.acquire(vm, pathToClaim(globalObject, graph, key)));
}

// With threads, the entry of a require map is added, evaluated and, if that fails, removed under a claim on its key.
static ALWAYS_INLINE void claimPath(JSGlobalObject* globalObject, JSModuleGraph* graph, ModuleClaim& claim, JSValue path)
{
    if (threadsEnabled()) [[unlikely]]
        claimPathWithThreads(globalObject, graph, claim, path);
}

static bool canPerformFastEnumeration(Structure* s)
{
    if (s->typeInfo().overridesGetOwnPropertySlot())
        return false;
    if (s->typeInfo().overridesAnyFormOfGetOwnPropertyNames())
        return false;
    if (hasIndexedProperties(s->indexingType()))
        return false;
    if (s->hasAnyKindOfGetterSetterProperties())
        return false;
    if (s->isUncacheableDictionary())
        return false;
    if (s->hasUnderscoreProtoPropertyExcludingOriginalProto())
        return false;
    return true;
}

static bool tryFastEnumeration(VM& vm, JSObject* object, const Invocable<void(UniquedStringImpl*, JSValue)> auto& function)
{
#if ENABLE(AOT)
    // A compiled object stands in the place of an ordinary one and is listed as the Structure of that one lists it.
    if (AOT::PropertyWalk::isCompiledObject(object)) {
        Vector<Identifier, 16> keys;
        MarkedArgumentBuffer values;
        bool hasUnderscoreProto = false;
        auto walked = AOT::PropertyWalk::forEachOwnPropertyAsCreated(vm, object, [&](const AOT::PropertyWalk::OwnProperty& own) -> IterationStatus {
            hasUnderscoreProto |= own.name == JSC::Identifiers::underscoreProtoAtom().impl();
            keys.append(Identifier::fromUid(vm, own.name));
            values.appendWithCrashOnOverflow(own.value);
            return IterationStatus::Continue;
        });
        if (walked != AOT::PropertyWalk::Result::Completed || hasUnderscoreProto)
            return false;
        for (size_t i = 0; i < keys.size(); i++)
            function(keys[i].impl(), values.at(i));
        return true;
    }
#endif
    SharedCellLocker threadLocker { object };
    Structure* structure = object->structure();
    if (!canPerformFastEnumeration(structure))
        return false;
    structure->forEachProperty(vm, [&](const PropertyTableEntry& entry) -> bool {
        function(entry.key(), object->getDirect(entry.offset()));
        return true;
    });
    return true;
}

extern "C" bool Bun__VM__specifierIsEvalEntryPoint(void*, EncodedJSValue);
extern "C" void Bun__VM__setEntryPointEvalResultCJS(void*, EncodedJSValue);
extern "C" void Bun__VM__noteCommonJSEvaluation(void*, EncodedJSValue);

// The module a require() function is bound to.
static JSCommonJSModule* requirerOf(JSValue require)
{
    auto* bound = dynamicDowncast<JSC::JSBoundFunction>(require);
    return bound ? dynamicDowncast<JSCommonJSModule>(bound->boundThis()) : nullptr;
}

// `require.main` of a require() that belongs to a Bun.ModuleGraph is the graph's first
// import, from the graph's cache: an own accessor on the function, shadowing the prototype's.
JSC_DEFINE_CUSTOM_GETTER(jsModuleGraphRequireMainGetter, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    auto* requirer = requirerOf(JSValue::decode(thisValue));
    JSModuleGraph* graph = requirer ? requirer->moduleGraph() : nullptr;
    if (!graph || graph->mainPath().isUndefined())
        return JSValue::encode(jsUndefined());
    return JSValue::encode(graph->requireMap()->get(globalObject, graph->mainPath()));
}

static void putModuleGraphRequireMain(VM& vm, JSFunction* requireFunction, JSCommonJSModule* requirer)
{
    if (requirer->moduleGraph())
        requireFunction->putDirectCustomAccessor(vm, WebCore::builtinNames(vm).mainPublicName(), JSC::CustomGetterSetter::create(vm, jsModuleGraphRequireMainGetter, nullptr), JSC::PropertyAttribute::CustomAccessor | JSC::PropertyAttribute::ReadOnly);
}

// The source a graph's module is compiled from: the same text, in a code-cache entry of its
// overlay shape's own. A graph's wrapper runs under the graph's overlay (below), and JSC's code
// cache shares compiled code, baseline JIT code included, between everything with the same key;
// that JIT code is only right under the scope chain it was first linked for. The cache key is the
// source's hash, so the shape goes into it: distinct shapes, distinct keys. Graphs of one shape
// share code; nothing shares with the host or with another shape.
//
// A stand-in: ES modules of a graph need none of this because JSC compiles them knowing their
// module scope (ModuleProgramExecutable). CommonJS wrappers should be compiled the same way.
class GraphCommonJSSourceProvider final : public JSC::SourceProvider {
public:
    static Ref<GraphCommonJSSourceProvider> create(Ref<JSC::SourceProvider>&& source, unsigned overlayShape)
    {
        return adoptRef(*new GraphCommonJSSourceProvider(WTF::move(source), overlayShape));
    }

    unsigned hash() const final { return m_source->hash() ^ m_overlayShape; }
    StringView source() const final { return m_source->source(); }
    bool hasTextOf(JSC::SourceProvider& other) const { return m_source.ptr() == &other || (m_source->hash() == other.hash() && m_source->source() == other.source()); }

private:
    GraphCommonJSSourceProvider(Ref<JSC::SourceProvider>&& source, unsigned overlayShape)
        : JSC::SourceProvider(source->sourceOrigin(), String(source->sourceURL()), String(source->preRedirectURL()), source->taintedness(), source->startPosition(), source->sourceType(), source->provenance())
        , m_source(WTF::move(source))
        , m_overlayShape(overlayShape)
    {
    }

    const Ref<JSC::SourceProvider> m_source;
    const unsigned m_overlayShape;
};

// The require map lacks the compiled files.
static bool hasLoadedCompiledCommonJSModule(Zig::GlobalObject* globalObject)
{
    return isBunTest && globalObject->aotInstance() && JSC::AOT::hasLoadedCommonJSFile(globalObject);
}

// LintNodes.cpp
JSValue valueUnlessLintLazy(JSGlobalObject*, JSObject*, const Identifier&, PropertySlot&);
void noteModuleLoadedForLint(JSGlobalObject*, JSValue file, JSObject* module);

struct RunningCommonJSFile {
    Zig::GlobalObject* globalObject;
    JSModuleGraph* graph;
    JSValue filename;
    const RunningCommonJSFile* requirer;
};
static thread_local const RunningCommonJSFile* innermostRunningFile = nullptr;

static bool evaluateCommonJSModuleOnce(JSC::VM& vm, Zig::GlobalObject* globalObject, JSCommonJSModule* moduleObject, JSString* dirname, JSValue filename)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    // The file can drop the last reference to its module.
    JSC::EnsureStillAliveScope keepAlive(moduleObject);
    moduleObject->isRunning = true;
    const RunningCommonJSFile runningFile { globalObject, moduleObject->moduleGraph(), filename, innermostRunningFile };
    // Threads that take turns on one VM would leave it pointing into frames that have returned.
    if (!vm.isThreadVM()) [[likely]]
        innermostRunningFile = &runningFile;
    auto fileEnds = WTF::makeScopeExit([&] {
        moduleObject->isRunning = false;
        innermostRunningFile = runningFile.requirer;
    });
    CellLocker threadLocker { moduleObject };
    SourceCode code = WTF::move(moduleObject->sourceCode);
    threadLocker.unlockEarly();
    // Parsing takes long.
    SuspendLocksScope suspendLocks;
    // JSC's code cache has the unlinked code of a source it has seen. Optimized JIT code belongs to a linked
    // CodeBlock, and evaluating the source again links another wrapper. So a graph calls the wrapper that
    // an earlier graph of its shape linked, if the text is still the same.
    String sharedWrapperKey;
    FunctionExecutable* sharedWrapper = nullptr;
    if (JSModuleGraph* graph = moduleObject->moduleGraph(); graph && code.provider()) {
        sharedWrapperKey = makeString(graph->overlayShape(), ':', code.provider()->sourceURL());
        if (CodeBlock* linked = globalObject->m_moduleGraphs->commonJSWrappers.get(sharedWrapperKey)) {
            auto* executable = uncheckedDowncast<FunctionExecutable>(linked->ownerExecutable());
            if (static_cast<GraphCommonJSSourceProvider*>(executable->source().provider())->hasTextOf(*code.provider())) {
                sharedWrapper = executable;
                graph->keepCommonJSWrapper(vm, linked);
            }
        }
        if (!sharedWrapper) {
            RefPtr<JSC::SourceProvider> provider = GraphCommonJSSourceProvider::create(*code.provider(), graph->overlayShape());
            Zig::addCodeCoverageSourceID(vm, *provider);
            code = SourceCode(WTF::move(provider), code.startOffset(), code.endOffset());
        }
    }

    // If an exception occurred somewhere else, we might have cleared the source code.
    if (code.isNull()) [[unlikely]] {
        throwException(globalObject, scope, createError(globalObject, "Failed to evaluate module"_s));
        return false;
    }

    // Node reports a CJS entry's top-level throw as origin "uncaughtException", not
    // "unhandledRejection"; record the entry mode for the run command. Only the root
    // module (m_id == ".") can be the entry, so the FFI compare runs at most once.
    if (auto* id = moduleObject->m_id.get(); id && id->length() == 1) [[unlikely]] {
        auto view = id->view(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        if (view == "."_s)
            Bun__VM__noteCommonJSEvaluation(globalObject->bunVM(), JSValue::encode(filename));
    }

    JSFunction* resolveFunction = nullptr;
    JSFunction* requireFunction = nullptr;
    const auto initializeModuleObject = [&]() {
        SourceCode resolveSourceCode = makeSource("resolve"_s, SourceOrigin(), SourceTaintedOrigin::Untainted);
        resolveFunction = JSC::JSBoundFunction::create(vm,
            globalObject,
            globalObject->requireResolveFunctionUnbound(),
            moduleObject,
            ArgList(), 1, Bun::commonStrings(vm).resolveString(), resolveSourceCode);
        RETURN_IF_EXCEPTION(scope, );

        SourceCode requireSourceCode = makeSource("require"_s, SourceOrigin(), SourceTaintedOrigin::Untainted);
        requireFunction = JSC::JSBoundFunction::create(vm,
            globalObject,
            globalObject->requireFunctionUnbound(),
            moduleObject,
            ArgList(), 1, Bun::commonStrings(vm).requireString(), requireSourceCode);
        RETURN_IF_EXCEPTION(scope, );
        requireFunction->putDirect(vm, JSC::Identifiers::resolveAtom(), resolveFunction, 0);
        RETURN_IF_EXCEPTION(scope, );
        putModuleGraphRequireMain(vm, requireFunction, moduleObject);
        moduleObject->putDirect(vm, WebCore::clientData(vm)->builtinNames().requirePublicName(), requireFunction, 0);
        RETURN_IF_EXCEPTION(scope, );
        moduleObject->hasEvaluated = true;
        moduleObject->hasBegunToRun = true;
    };

    if (Bun__VM__specifierIsEvalEntryPoint(globalObject->bunVM(), JSValue::encode(filename))) [[unlikely]] {
        initializeModuleObject();
        scope.assertNoExceptionExceptTermination();

        // Using same approach as node, `arguments` in the entry point isn't defined
        // https://github.com/nodejs/node/blob/592c6907bfe1922f36240e9df076be1864c3d1bd/lib/internal/process/execution.js#L92
        auto exports = moduleObject->exportsObject();
        RETURN_IF_EXCEPTION(scope, {});
        globalObject->putDirect(vm, builtinNames(vm).exportsPublicName(), exports, 0);
        globalObject->putDirect(vm, builtinNames(vm).requirePublicName(), requireFunction, 0);
        Bun::putDirectNamed(vm, globalObject, "module"_s, moduleObject);
        Bun::putDirectNamed(vm, globalObject, "__filename"_s, filename);
        Bun::putDirectNamed(vm, globalObject, "__dirname"_s, dirname);

        // The 3-arg JSC::evaluate overload catches the exception into a
        // discarded NakedPtr (Completion.h), so a require() failure or any
        // throw in an eval-entry body would vanish and the process would
        // exit 0 silently. Use the out-param overload and rethrow.
        WTF::NakedPtr<JSC::Exception> returnedException;
        JSValue result = JSC::evaluate(globalObject, code, jsUndefined(), returnedException);
        if (returnedException) [[unlikely]] {
            scope.throwException(globalObject, returnedException.get());
            return false;
        }
        ASSERT(result);

        Bun__VM__setEntryPointEvalResultCJS(globalObject->bunVM(), JSValue::encode(result));

        RELEASE_AND_RETURN(scope, true);
    }

#if ENABLE(AOT)
    // The original of a mocked file.
    if (String key = isBunTest && globalObject->aotInstance() && filename.isString() ? asString(filename)->tryGetValue()->get() : String(); key.contains('?') && JSC::AOT::isCompiledOriginal(globalObject, key)) {
        initializeModuleObject();
        RETURN_IF_EXCEPTION(scope, false);
        MarkedArgumentBuffer args;
        JSValue exports = moduleObject->exportsObject();
        RETURN_IF_EXCEPTION(scope, false);
        args.append(exports);
        args.append(requireFunction);
        args.append(moduleObject);
        args.append(filename);
        args.append(dirname);
        Zig::noteOriginalUnderPreloadMock(globalObject, key);
        bool didRun = JSC::AOT::tryEvaluateCommonJSOriginal(globalObject, key, args);
        RETURN_IF_EXCEPTION(scope, false);
        RELEASE_ASSERT(didRun);
        return true;
    }
#endif

    // Same out-param pattern as the eval-entry path above: the 3-arg
    // overload would swallow the exception, leaving the misleading
    // "function wrapper" TypeError below instead of the real error.
    WTF::NakedPtr<JSC::Exception> wrapperException;
    JSValue fnValue = sharedWrapper ? JSValue(JSFunction::create(vm, globalObject, sharedWrapper, moduleObject->moduleGraph()->overlay())) : JSC::evaluate(globalObject, code, jsUndefined(), wrapperException);
    if (wrapperException) [[unlikely]] {
        scope.throwException(globalObject, wrapperException.get());
        return false;
    }
    ASSERT(fnValue);

    // A graph's module: the wrapper closes over the graph's overlay instead of the global scope.
    // Only a wrapper that closed over the global scope and has not been linked yet can be moved:
    // one a custom `Module.wrapper` made inside another function reads that function's variables by
    // their offsets in its scope, and one that already ran was compiled for the chain it ran in.
    JSModuleGraph* graph = moduleObject->moduleGraph();
    if (auto* wrapper = graph ? dynamicDowncast<JSFunction>(fnValue) : nullptr; wrapper && !wrapper->isHostFunction() && wrapper->scope() == globalObject->globalScope() && !wrapper->jsExecutable()->eitherCodeBlock())
        fnValue = JSFunction::create(vm, globalObject, wrapper->jsExecutable(), graph->overlay());

    JSObject* fn = fnValue.getObject();
    if (!fn) [[unlikely]] {
        scope.throwException(globalObject, createTypeError(globalObject, "Expected CommonJS module to have a function wrapper. If you weren't messing around with Bun's internals, this is a bug in Bun"_s));
        RELEASE_AND_RETURN(scope, false);
    }

    JSC::CallData callData = JSC::getCallData(fn);
    if (callData.type == CallData::Type::None) [[unlikely]] {
        scope.throwException(globalObject, createTypeError(globalObject, "Expected CommonJS module to have a function wrapper. If you weren't messing around with Bun's internals, this is a bug in Bun"_s));
        RELEASE_AND_RETURN(scope, false);
    }

    initializeModuleObject();
    RETURN_IF_EXCEPTION(scope, false);

    MarkedArgumentBuffer args;
    auto exports = moduleObject->exportsObject();
    RETURN_IF_EXCEPTION(scope, false);
    args.append(exports); // exports
    args.append(requireFunction); // require
    args.append(moduleObject); // module
    args.append(filename); // filename
    args.append(dirname); // dirname

    if (auto* jsFunction = dynamicDowncast<JSC::JSFunction>(fn); jsFunction && !jsFunction->isHostFunction()) {
        if (jsFunction->jsExecutable()->parameterCount() > 5) {
            // it expects ImportMetaObject
            auto* importMeta = Zig::ImportMetaObject::create(globalObject, filename);
            RETURN_IF_EXCEPTION(scope, false);
            importMeta->setModuleGraph(vm, graph);
            args.append(importMeta);
        }
    }

    // Clear the source code as early as possible.
    code = {};

    // Call the CommonJS module wrapper function.
    //
    //    fn(exports, require, module, __filename, __dirname) { /* code */ }(exports, require, module, __filename, __dirname)
    //
    JSC::profiledCall(globalObject, ProfilingReason::API, fn, callData, moduleObject, args);
    RETURN_IF_EXCEPTION(scope, false);
    noteModuleLoadedForLint(globalObject, filename, moduleObject);
    RETURN_IF_EXCEPTION(scope, false);

    if (auto* wrapper = graph && !sharedWrapper ? dynamicDowncast<JSFunction>(fn) : nullptr; wrapper && !wrapper->isHostFunction() && wrapper->scope() == graph->overlay()) {
        if (CodeBlock* linked = wrapper->jsExecutable()->codeBlockForCall()) {
            linked = linked->baselineAlternative();
            globalObject->m_moduleGraphs->commonJSWrappers.set(sharedWrapperKey, linked);
            graph->keepCommonJSWrapper(vm, linked);
        }
    }
    return true;
}

static JSCommonJSModule* findInRequireMap(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key)
{
    JSMap* requireMap = requireMapOf(globalObject, moduleGraphOfLoader(globalObject, loader));
    if (!requireMap->size())
        return nullptr;
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue entry = requireMap->get(globalObject, jsString(vm, key.string().impl()));
    RETURN_IF_EXCEPTION(scope, nullptr);
    return dynamicDowncast<JSCommonJSModule>(entry);
}

// A run on another thread counts only once it has ended. Until then it can throw, or be waiting for this thread.
static NEVER_INLINE bool hasRunAsCommonJSWithThreads(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* module = findInRequireMap(globalObject, loader, key);
    RETURN_IF_EXCEPTION(scope, false);
    // module._compile() runs a file without a claim.
    if (!module || !module->hasBegunToRun || (module->isRunning && vm.group()->hasThreads()))
        return false;
    if (ModuleClaim::isOwnedByOtherThread(vm, pathToClaim(globalObject, moduleGraphOfLoader(globalObject, loader), key).impl()))
        return false;
    // One that has thrown meanwhile has left the map.
    RELEASE_AND_RETURN(scope, findInRequireMap(globalObject, loader, key) == module);
}

bool hasRunAsCommonJS(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key)
{
    if (!hasCommonJSExtension(key.string())) [[likely]]
        return false;
    if (threadsEnabled()) [[unlikely]]
        return hasRunAsCommonJSWithThreads(globalObject, loader, key);
    auto* module = findInRequireMap(globalObject, loader, key);
    return module && module->hasBegunToRun;
}

bool isRunningAsCommonJS(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto* module = findInRequireMap(globalObject, loader, key);
    RETURN_IF_EXCEPTION(scope, false);
    if (module && module->isRunning)
        return true;
    JSModuleGraph* graph = moduleGraphOfLoader(globalObject, loader);
    for (auto* file = innermostRunningFile; file; file = file->requirer) {
        if (file->globalObject != globalObject || file->graph != graph || !file->filename.isString())
            continue;
        const String filename { asString(file->filename)->value(globalObject)->get() };
        RETURN_IF_EXCEPTION(scope, false);
        if (filename == key.string())
            return true;
    }
    return false;
}

// The files that an import awaited when require() of them threw, by `requireMap`'s keys. The import doesn't run them again.
static JSMap* filesThatThrew(VM& vm, JSMap* requireMap)
{
    JSValue files = requireMap->getDirect(vm, WebCore::builtinNames(vm).filesThatThrewPrivateName());
    return files ? uncheckedDowncast<JSMap>(files) : nullptr;
}

// So that the next require() runs the file again.
// The entry can already be gone: `delete require.cache[__filename]; throw ...`, or a graph's dispose().
static void removeFromRequireMapAfterThrow(Zig::GlobalObject* globalObject, JSCommonJSModule* module, JSValue key)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSMap* requireMap = requireMapOf(globalObject, module->moduleGraph());
    JSC__JSMap__remove(requireMap, globalObject, JSValue::encode(key));
    RETURN_IF_EXCEPTION(scope, );
    if (!module->isAwaitedByImport) [[likely]]
        return;
    // The import may be another thread's. See KeptCommonJSText.
    if (threadsEnabled() && vm.group()->hasThreads())
        return;
    JSMap* files = filesThatThrew(vm, requireMap);
    if (!files) {
        files = JSMap::create(vm, globalObject->mapStructure());
        requireMap->putDirect(vm, WebCore::builtinNames(vm).filesThatThrewPrivateName(), files);
    }
    RELEASE_AND_RETURN(scope, files->set(globalObject, key, jsBoolean(true)));
}

bool JSCommonJSModule::load(JSC::VM& vm, Zig::GlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (SharedCellLocker threadLocker { this }; this->hasEvaluated || this->sourceCode.isNull()) {
        return true;
    }

    evaluateCommonJSModuleOnce(
        globalObject->vm(),
        globalObject,
        this,
        this->m_dirname.get(),
        this->m_filename.get());

    if (auto exception = scope.exception()) {
        if (vm.hasPendingTerminationException()) [[unlikely]]
            return false;
        (void)scope.tryClearException();

        removeFromRequireMapAfterThrow(globalObject, this, this->filename());
        RETURN_IF_EXCEPTION(scope, false);

        scope.throwException(globalObject, exception);
        return false;
    }

    return true;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionEvaluateCommonJSModule, (JSGlobalObject * lexicalGlobalObject, CallFrame* callframe))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    // These casts are jsDynamicCast because require.cache pollution + invalid
    // this calls can put arbitrary values here instead of JSCommonJSModule*
    ASSERT(callframe->argumentCount() == 2);
    JSCommonJSModule* moduleObject = dynamicDowncast<JSCommonJSModule>(callframe->uncheckedArgument(0));
    JSCommonJSModule* referrer = dynamicDowncast<JSCommonJSModule>(callframe->uncheckedArgument(1));
    if (!moduleObject) [[unlikely]] {
        RELEASE_AND_RETURN(throwScope, JSValue::encode(jsUndefined()));
    }

    JSValue returnValue = jsNull();
    // See requireCompiledModule().
    bool isListedByHost = moduleObject->compiledModule == JSCommonJSModule::noCompiledModule || moduleObject->compiledModuleLoadedInto != JSCommonJSModule::noCompiledModule;
    if (referrer && isListedByHost && !std::exchange(moduleObject->isListedAsChild, false) && referrer->listsAsChild(moduleObject)) [[likely]] {
        CellLocker threadLocker { referrer };
        if (referrer->m_childrenValue) [[unlikely]] {
            // It's too hard to append from native code:
            // referrer.children.indexOf(moduleObject) === -1 && referrer.children.push(moduleObject)
            returnValue = referrer->m_childrenValue.get();
        } else {
            referrer->addChild(vm, moduleObject);
        }
    }
    if (referrer && Bun::hasCompiledModules()) [[unlikely]]
        Bun::noteRequirerOfLoadedModule(globalObject, referrer, moduleObject);

    moduleObject->load(vm, globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});

    if (threadsEnabled()) [[unlikely]] {
        if (JSCommonJSModule::tryAddToChildrenArray(globalObject, returnValue, moduleObject))
            returnValue = jsNull();
        RETURN_IF_EXCEPTION(throwScope, {});
    }

    RELEASE_AND_RETURN(throwScope, JSValue::encode(returnValue));
}

JSC_DEFINE_HOST_FUNCTION(requireResolvePathsFunction, (JSGlobalObject * globalObject, CallFrame* callframe))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue request = callframe->argument(0);

    if (!request.isString()) {
        Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "request"_s, "string"_s, request);
        scope.release();
        return {};
    }

    String requestStr = request.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    // A builtin name is short, so a request whose UTF-8 form does not fit in a buffer is not one.
    if (auto utf8 = UTF8View::tryCreate(requestStr)) {
        auto span = utf8->span();
        if (ModuleLoader__isBuiltin(span.data(), span.size())) {
            return JSC::JSValue::encode(JSC::jsNull());
        }
    }

    // This function is not bound with the module object. This is because nearly
    // no one uses this and it is not worth creating an extra bound function for
    // every single module. Instead, we can unwrap the bound function that we
    // can see through the `this`.
    JSValue thisValue = callframe->thisValue();
    auto* requireResolveBound = dynamicDowncast<JSC::JSBoundFunction>(thisValue);
    if (!requireResolveBound) [[unlikely]] {
        RELEASE_AND_RETURN(scope, JSValue::encode(constructEmptyArray(globalObject, nullptr, 0)));
    }
    auto* boundModule = dynamicDowncast<Bun::JSCommonJSModule>(requireResolveBound->boundThis());
    if (!boundModule) [[unlikely]] {
        RELEASE_AND_RETURN(scope, JSValue::encode(constructEmptyArray(globalObject, nullptr, 0)));
    }
    JSString* filename = dynamicDowncast<JSString>(boundModule->filename());
    if (!filename) [[unlikely]] {
        RELEASE_AND_RETURN(scope, JSValue::encode(constructEmptyArray(globalObject, nullptr, 0)));
    }
    RETURN_IF_EXCEPTION(scope, {});
    Bun::PathResolveModule parent = { .paths = nullptr, .filename = filename, .pathsArrayLazy = true };
    RELEASE_AND_RETURN(scope, JSValue::encode(Bun::resolveLookupPaths(globalObject, requestStr, parent)));
}

JSC_DEFINE_CUSTOM_GETTER(jsRequireCacheGetter, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    auto* requirer = requirerOf(JSValue::decode(thisValue));
    // The FTL passes the inlined code's realm, which can be a node:vm context. Contexts don't have a require cache.
    return JSValue::encode(requireCacheOf(defaultGlobalObject(globalObject), requirer ? requirer->moduleGraph() : nullptr, requirer));
}

JSValue requireCacheOf(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSCommonJSModule* owner)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!graph)
        RELEASE_AND_RETURN(scope, globalObject->lazyRequireCacheObject());
    if (JSValue existing = graph->requireCache())
        return existing;
    JSValue cache = createRequireCacheObject(globalObject, graph->requireMap(), owner);
    RETURN_IF_EXCEPTION(scope, {});
    return graph->setRequireCache(vm, cache);
}

JSValue createRequireCacheObject(JSC::JSGlobalObject* globalObject, JSC::JSMap* requireMap, JSCommonJSModule* owner)
{
    auto& vm = globalObject->vm();
    auto code = Bun::hasCompiledModules() ? compiledCommonJSCreateRequireCacheOverCompiledProgramCodeGenerator(vm) : commonJSCreateRequireCacheCodeGenerator(vm);
    auto* createRequireCache = JSFunction::create(vm, globalObject, code, globalObject);
    MarkedArgumentBuffer args;
    args.append(requireMap);
    args.append(owner ? JSValue(owner) : jsUndefined());
    return JSC::profiledCall(globalObject, ProfilingReason::API, createRequireCache, JSC::getCallData(createRequireCache), jsUndefined(), args);
}

JSC_DEFINE_CUSTOM_SETTER(jsRequireCacheSetter,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSObject* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;

    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    RELEASE_AND_RETURN(scope, Bun::defineOwnDataProperty(globalObject, thisObject, propertyName, JSValue::decode(value), 0));
}

JSC_DEFINE_CUSTOM_GETTER(jsRequireExtensionsGetter, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    // `globalObject` can be a node:vm context. See jsRequireCacheGetter.
    Zig::GlobalObject* thisObject = defaultGlobalObject(globalObject);
    return JSValue::encode(thisObject->lazyRequireExtensionsObject());
}

JSC_DEFINE_CUSTOM_SETTER(jsRequireExtensionsSetter,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSObject* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;

    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    RELEASE_AND_RETURN(scope, Bun::defineOwnDataProperty(globalObject, thisObject, propertyName, JSValue::decode(value), 0));
}

static const HashTableValue RequireResolveFunctionPrototypeValues[] = {
    { "paths"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, requireResolvePathsFunction, 1 } },
};

static const HashTableValue RequireFunctionPrototypeValues[] = {
    { "cache"_s, static_cast<unsigned>(JSC::PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, jsRequireCacheGetter, jsRequireCacheSetter } },
    { "extensions"_s, static_cast<unsigned>(JSC::PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, jsRequireExtensionsGetter, jsRequireExtensionsSetter } },
};

Structure* RequireFunctionPrototype::createStructure(
    JSC::VM& vm,
    JSC::JSGlobalObject* globalObject)
{
    auto* structure = Structure::create(vm, globalObject, globalObject->functionPrototype(), TypeInfo(ObjectType, StructureFlags), info());
    structure->setMayBePrototype(true);
    return structure;
}

Structure* RequireResolveFunctionPrototype::createStructure(
    JSC::VM& vm,
    JSC::JSGlobalObject* globalObject)
{
    auto* structure = Structure::create(vm, globalObject, globalObject->functionPrototype(), TypeInfo(ObjectType, StructureFlags), info());
    structure->setMayBePrototype(true);
    return structure;
}

RequireResolveFunctionPrototype* RequireResolveFunctionPrototype::create(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);

    auto* structure = RequireResolveFunctionPrototype::createStructure(vm, globalObject);
    RequireResolveFunctionPrototype* prototype = new (NotNull, JSC::allocateCell<RequireResolveFunctionPrototype>(vm)) RequireResolveFunctionPrototype(vm, structure);
    prototype->finishCreation(vm);
    return prototype;
}

RequireFunctionPrototype* RequireFunctionPrototype::create(
    JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);

    auto* structure = RequireFunctionPrototype::createStructure(vm, globalObject);
    RequireFunctionPrototype* prototype = new (NotNull, JSC::allocateCell<RequireFunctionPrototype>(vm)) RequireFunctionPrototype(vm, structure);
    prototype->finishCreation(vm);

    prototype->putDirect(vm, JSC::Identifiers::resolveAtom(), uncheckedDowncast<Zig::GlobalObject>(globalObject)->requireResolveFunctionUnbound(), 0);

    return prototype;
}

// No file of an ahead-of-time executable is in the require map.
JSC_DEFINE_CUSTOM_GETTER(jsRequireMainOfExecutableGetter, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue, JSC::PropertyName))
{
    return JSValue::encode(Bun::mainModuleOfExecutable(uncheckedDowncast<Zig::GlobalObject>(globalObject)));
}

// The property is read-only, so no store gets here. What describes it holds a function under `set`, as it does where the accessor is made of a function of the library.
JSC_DEFINE_CUSTOM_SETTER(jsRequireMainOfExecutableSetter, (JSC::JSGlobalObject*, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::PropertyName))
{
    return true;
}

void RequireFunctionPrototype::finishCreation(JSC::VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    auto* globalObject = this->globalObject();

    Bun::reifyStaticPropertyTable(vm, info(), RequireFunctionPrototypeValues, *this);
    if (Bun::hasCompiledModules()) {
        this->putDirectCustomAccessor(vm, WebCore::builtinNames(vm).mainPublicName(), JSC::CustomGetterSetter::create(vm, jsRequireMainOfExecutableGetter, jsRequireMainOfExecutableSetter), JSC::PropertyAttribute::CustomAccessor | JSC::PropertyAttribute::ReadOnly);
        return;
    }
    JSC::JSFunction* requireDotMainFunction = JSFunction::create(
        vm,
        globalObject,
        commonJSMainCodeGenerator(vm),
        globalObject->globalScope());

    this->putDirectAccessor(
        globalObject,
        JSC::Identifier::fromString(vm, "main"_s),
        JSC::GetterSetter::create(vm, globalObject, requireDotMainFunction, requireDotMainFunction),
        PropertyAttribute::Accessor | PropertyAttribute::ReadOnly | 0);
}

JSC_DEFINE_CUSTOM_GETTER(getterFilename, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }
    return JSValue::encode(thisObject->m_filename.get());
}
JSC_DEFINE_CUSTOM_GETTER(getterId, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }
    return JSValue::encode(thisObject->m_id.get());
}

JSC_DEFINE_CUSTOM_GETTER(getterPath, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }
    return JSValue::encode(thisObject->m_dirname.get());
}

JSC_DEFINE_CUSTOM_GETTER(getterParent, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }

    ModuleLocker moduleLocker;
    if (thisObject->m_overriddenParent) {
        return JSValue::encode(thisObject->m_overriddenParent.get());
    }

    if (thisObject->m_parent) {
        auto* parent = thisObject->m_parent.get();
        return JSValue::encode(parent);
    }

    auto* parentOfCompiledModule = thisObject->m_isParentStored ? nullptr : Bun::parentOfCompiledModule(thisObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (parentOfCompiledModule) {
        if (auto* parent = dynamicDowncast<JSCommonJSModule>(parentOfCompiledModule))
            thisObject->setParent(vm, parent);
        return JSValue::encode(parentOfCompiledModule);
    }

    // initialize parent by checking if it is the main module. we do this lazily because most people
    // dont need `module.parent` and creating commonjs module records is done a ton.
    auto idValue = thisObject->m_id.get();
    if (idValue) {
        auto id = idValue->view(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (id == "."_s) {
            thisObject->m_overriddenParent.set(globalObject->vm(), thisObject, jsNull());
            return JSValue::encode(jsNull());
        }
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_CUSTOM_SETTER(setterPath,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSString* string = JSValue::decode(value).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    thisObject->m_dirname.set(globalObject->vm(), thisObject, string);
    return true;
}

extern "C" JSC::EncodedJSValue Resolver__propForRequireMainPaths(JSGlobalObject*);

JSC_DEFINE_CUSTOM_GETTER(getterPaths, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());

    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }

    CellLocker threadLocker { thisObject };
    if (!thisObject->m_paths) {
        JSValue filename = thisObject->filename();
        ASSERT(filename);
        String filenameWtfStr = filename.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        BunString filenameStr = Bun::toString(filenameWtfStr);
        JSValue paths = JSValue::decode(Resolver__nodeModulePathsJSValue(&filenameStr, globalObject, true));
        RETURN_IF_EXCEPTION(scope, {});
        thisObject->m_paths.set(globalObject->vm(), thisObject, paths);
        return JSValue::encode(paths);
    }

    return JSValue::encode(thisObject->m_paths.get());
}

JSC_DEFINE_CUSTOM_SETTER(setterChildren,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;
    auto store = [&] {
        CellLocker threadLocker { thisObject };
        {
            WTF::Locker locker { thisObject->cellLock() };
            thisObject->m_children.clear();
        }
        thisObject->forgetCompiledModulesAmongChildren();
        thisObject->m_childrenValue.set(globalObject->vm(), thisObject, JSValue::decode(value));
    };
#if ENABLE(AOT)
    if (thisObject->areChildrenListedByEngine()) [[unlikely]] {
        // In the getter's order, or it could lend ModuleLocker and then append a dropped child to the new value.
        SuspendLocksScope suspendLocks;
        ModuleLocker moduleLocker;
        Bun::dropNewChildrenOfCompiledModule(thisObject);
        store();
        return true;
    }
#endif
    store();
    return true;
}

JSC_DEFINE_CUSTOM_GETTER(getterChildren, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    JSCommonJSModule* mod = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!mod) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }

    auto throwScope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (mod->areChildrenListedByEngine()) [[unlikely]] {
        // The caller may hold the lock of a cell, and this locks others under ModuleLocker (lock rule 7).
        SuspendLocksScope suspendLocks;
        bool areShown = Bun::appendNewChildrenOfCompiledModule(globalObject, mod);
        RETURN_IF_EXCEPTION(throwScope, {});
        if (!areShown)
            return JSValue::encode(jsUndefined());
    }

    CellLocker threadLocker { mod };
    if (!mod->m_childrenValue) {
        mod->createChildrenArray(globalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
    }

    return JSValue::encode(mod->m_childrenValue.get());
}

JSC_DEFINE_CUSTOM_GETTER(getterLoaded, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }

    return JSValue::encode(jsBoolean(thisObject->hasEvaluated));
}

JSC_DEFINE_CUSTOM_SETTER(setterPaths,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;

    CellLocker threadLocker { thisObject };
    thisObject->m_paths.set(globalObject->vm(), thisObject, JSValue::decode(value));
    return true;
}

JSC_DEFINE_CUSTOM_SETTER(setterFilename,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSString* string = JSValue::decode(value).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    thisObject->m_filename.set(globalObject->vm(), thisObject, string);
    return true;
}

JSC_DEFINE_CUSTOM_SETTER(setterId,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSString* string = JSValue::decode(value).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    thisObject->m_id.set(globalObject->vm(), thisObject, string);
    return true;
}
JSC_DEFINE_CUSTOM_SETTER(setterParent,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;

    JSValue decodedValue = JSValue::decode(value);
    ModuleLocker moduleLocker;
    thisObject->m_isParentStored = true;

    if (auto* parent = dynamicDowncast<JSCommonJSModule>(decodedValue)) {
        thisObject->setParent(JSC::getVM(globalObject), parent);
        thisObject->m_overriddenParent.clear();
    } else {
        thisObject->clearParent();
        bool keepsFormerParentAlive = thisObject->m_overriddenParent && dynamicDowncast<JSCommonJSModule>(thisObject->m_overriddenParent.get());
        if (keepsFormerParentAlive)
            thisObject->m_overriddenParent.clear();
    }

    return true;
}
JSC_DEFINE_CUSTOM_SETTER(setterLoaded,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;

    thisObject->hasEvaluated = JSValue::decode(value).toBoolean(globalObject);

    return true;
}

JSC_DEFINE_CUSTOM_GETTER(getterUnderscoreCompile, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }
    if (thisObject->m_overriddenCompile) {
        return JSValue::encode(thisObject->m_overriddenCompile.get());
    }
    return JSValue::encode(defaultGlobalObject(globalObject)->modulePrototypeUnderscoreCompileFunction());
}

JSC_DEFINE_CUSTOM_SETTER(setterUnderscoreCompile,
    (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value, JSC::PropertyName propertyName))
{
    JSCommonJSModule* thisObject = dynamicDowncast<JSCommonJSModule>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;
    JSValue decodedValue = JSValue::decode(value);
    thisObject->m_overriddenCompile.set(globalObject->vm(), thisObject, decodedValue);
    return true;
}

JSC_DEFINE_HOST_FUNCTION(functionJSCommonJSModule_compile, (JSGlobalObject * globalObject, CallFrame* callframe))
{
    auto* moduleObject = dynamicDowncast<JSCommonJSModule>(callframe->thisValue());
    if (!moduleObject) {
        return JSValue::encode(jsUndefined());
    }

    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    String sourceString = callframe->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});

    JSValue filenameValue = callframe->argument(1);
    String filenameString = filenameValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});

    ModuleLocker moduleLocker;
    CellLocker threadLocker { moduleObject };
    String wrappedString;
    auto* zigGlobalObject = uncheckedDowncast<Zig::GlobalObject>(globalObject);
    if (zigGlobalObject->hasOverriddenModuleWrapper) [[unlikely]] {
        wrappedString = makeString(
            zigGlobalObject->m_moduleWrapperStart,
            sourceString,
            zigGlobalObject->m_moduleWrapperEnd);
    } else {
        wrappedString = makeString(commonJSDefaultWrapperStart, sourceString, "\n"_s, commonJSDefaultWrapperEnd);
    }

    moduleObject->sourceCode = makeSource(
        WTF::move(wrappedString),
        SourceOrigin(URL::fileURLWithFileSystemPath(filenameString)),
        JSC::SourceTaintedOrigin::Untainted,
        filenameString,
        WTF::TextPosition(),
        JSC::SourceProviderSourceType::Program);

    JSValue dirnameValue = Bun::pathDirname(globalObject, filenameValue);
    RETURN_IF_EXCEPTION(throwScope, {});

    String dirnameString = dirnameValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});

    WTF::NakedPtr<JSC::Exception> exception;
    evaluateCommonJSModuleOnce(
        vm,
        uncheckedDowncast<Zig::GlobalObject>(globalObject),
        moduleObject,
        jsString(vm, dirnameString.impl()),
        jsString(vm, filenameString.impl()));
    RETURN_IF_EXCEPTION(throwScope, {});

    return JSValue::encode(jsUndefined());
}

static const struct HashTableValue JSCommonJSModulePrototypeTableValues[] = {
    { "_compile"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor | PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::GetterSetterType, getterUnderscoreCompile, setterUnderscoreCompile } },
    { "children"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor | PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::GetterSetterType, getterChildren, setterChildren } },
    { "filename"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, getterFilename, setterFilename } },
    { "id"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, getterId, setterId } },
    { "loaded"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, getterLoaded, setterLoaded } },
    { "parent"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor | PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::GetterSetterType, getterParent, setterParent } },
    { "path"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, getterPath, setterPath } },
    { "paths"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, getterPaths, setterPaths } },
};

class JSCommonJSModulePrototype final : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;
    static JSCommonJSModulePrototype* create(
        JSC::VM& vm,
        JSC::Structure* structure)
    {
        JSCommonJSModulePrototype* prototype = new (NotNull, Bun::allocatePlainObjectCell(vm, sizeof(JSCommonJSModulePrototype))) JSCommonJSModulePrototype(vm, structure);
        prototype->finishCreation(vm);
        return prototype;
    }

    static JSC::Structure* createStructure(
        JSC::VM& vm,
        JSC::JSGlobalObject* globalObject,
        JSC::JSValue prototype)
    {
        auto* structure = Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::ObjectType, StructureFlags), info());
        structure->setMayBePrototype(true);
        return structure;
    }

    DECLARE_INFO;

    JSCommonJSModulePrototype(
        JSC::VM& vm,
        JSC::Structure* structure)
        : Base(vm, structure)
    {
    }

    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSCommonJSModulePrototype, Base);
        return &vm.plainObjectSpace();
    }

    void finishCreation(JSC::VM& vm)
    {
        Base::finishCreation(vm);
        ASSERT(inherits(info()));
        Bun::reifyStaticPropertyTable(vm, info(), JSCommonJSModulePrototypeTableValues, *this);
    }
};

const JSC::ClassInfo JSCommonJSModulePrototype::s_info = { "Module"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSCommonJSModulePrototype) };

void JSCommonJSModule::finishCreation(JSC::VM& vm, const JSC::SourceCode& sourceCode)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    this->sourceCode = sourceCode;
}

JSC::Structure* JSCommonJSModule::createStructure(
    JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);

    auto* prototype = JSCommonJSModulePrototype::create(vm, JSCommonJSModulePrototype::createStructure(vm, globalObject, globalObject->objectPrototype()));

    // Do not set the number of inline properties on this structure
    // there may be an off-by-one error in the Structure which causes `require.id` to become the require
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::ObjectType, StructureFlags), info(), NonArray);
}

void JSCommonJSModule::setParent(JSC::VM& vm, JSCommonJSModule* parent)
{
    m_parent = JSC::Weak<JSCommonJSModule>(parent);
    JSValue filename = parent->filename();
    m_parentFilename.setMayBeNull(vm, this, filename && filename.isString() ? asString(filename) : nullptr);
}

void JSCommonJSModule::clearParent()
{
    m_parent = {};
    m_parentFilename.clear();
}

JSValue JSCommonJSModule::parentFilename() const
{
    auto* parent = m_parent.get();
    return parent ? parent->filename() : JSValue(m_parentFilename.get());
}

JSCommonJSModule* JSCommonJSModule::create(
    JSC::VM& vm,
    JSC::Structure* structure,
    JSC::JSString* id,
    JSValue filename,
    JSC::JSString* dirname,
    const JSC::SourceCode& sourceCode,
    JSModuleGraph* moduleGraph)
{
    JSCommonJSModule* cell = new (NotNull, JSC::allocateCell<JSCommonJSModule>(vm)) JSCommonJSModule(vm, structure, id, filename, dirname);
    cell->finishCreation(vm, sourceCode);
    cell->setModuleGraph(vm, moduleGraph);
    return cell;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionCreateCommonJSModule, (JSGlobalObject * globalObject, CallFrame* callframe))
{
    RELEASE_ASSERT(callframe->argumentCount() == 4);
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));

    auto id = callframe->uncheckedArgument(0).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue object = callframe->uncheckedArgument(1);
    JSValue hasEvaluated = callframe->uncheckedArgument(2);
    ASSERT(hasEvaluated.isBoolean());
    JSValue requirer = callframe->uncheckedArgument(3);
    JSValue parent = Bun::parentSeenBy(uncheckedDowncast<Zig::GlobalObject>(globalObject), id, requirer);
    RETURN_IF_EXCEPTION(scope, {});

    auto* module = JSCommonJSModule::create(uncheckedDowncast<Zig::GlobalObject>(globalObject), id, object, hasEvaluated.isTrue(), parent);
    RETURN_IF_EXCEPTION(scope, {});
    // The require cache holds a module that requires another. What stands in for a file of the executable is in no cache, so the module that has it for a parent holds it.
    if (parent != requirer)
        module->m_overriddenParent.set(JSC::getVM(globalObject), module, parent);
    return JSValue::encode(module);
}

JSCommonJSModule* JSCommonJSModule::create(
    Zig::GlobalObject* globalObject,
    JSC::JSString* requireMapKey,
    JSValue exportsObject,
    bool hasEvaluated,
    JSValue parent)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto key = requireMapKey->value(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    auto index = reverseFind(key, PLATFORM_SEP, length(key));

    JSString* dirname;
    if (index != WTF::notFound) {
        dirname = JSC::jsSubstring(globalObject, requireMapKey, 0, index);
        RETURN_IF_EXCEPTION(scope, nullptr);
    } else {
        dirname = jsEmptyString(vm);
    }

    auto* out = JSCommonJSModule::create(
        vm,
        globalObject->CommonJSModuleObjectStructure(),
        requireMapKey, requireMapKey, dirname, SourceCode());

    if (exportsObject) {
        out->putDirect(
            vm,
            WebCore::clientData(vm)->builtinNames().exportsPublicName(),
            exportsObject,
            0);
    }
    out->hasEvaluated = hasEvaluated;
    if (parent && parent.isCell()) {
        if (auto* parentModule = dynamicDowncast<JSCommonJSModule>(parent)) {
            out->setModuleGraph(vm, parentModule->moduleGraph());
            out->setParent(vm, parentModule);
        } else {
            out->m_overriddenParent.set(vm, out, parent);
        }
    } else if (parent) {
        out->m_overriddenParent.set(vm, out, parent);
    }

    return out;
}

JSCommonJSModule* JSCommonJSModule::create(
    Zig::GlobalObject* globalObject,
    const WTF::String& key,
    JSValue exportsObject,
    bool hasEvaluated,
    JSValue parent)
{
    auto& vm = JSC::getVM(globalObject);
    auto* requireMapKey = JSC::jsStringWithCache(vm, key.impl());
    return JSCommonJSModule::create(globalObject, requireMapKey, exportsObject, hasEvaluated, parent);
}

void JSCommonJSModule::addChild(JSC::VM& vm, JSCommonJSModule* child)
{
    CellLocker threadLocker { this };
    // The search takes no lock: only the JS thread writes m_children, and the GC marker thread only reads it.
    JSValue value = child;
    if (child->hasBeenAddedAsChild && m_children.reverseFindIf([&](auto& listed) { return listed.get() == value; }) != WTF::notFound)
        return;
    child->hasBeenAddedAsChild = true;
    WTF::Locker locker { cellLock() };
    m_children.append(WriteBarrier<Unknown>());
    m_children.last().set(vm, this, child);
}

bool JSCommonJSModule::tryAddToChildrenArray(JSC::JSGlobalObject* globalObject, JSValue children, JSObject* child)
{
    if (!isJSArray(children))
        return false;
    JSArray* list = asArray(children);
    CellLocker threadLocker { list };
    if (!globalObject->isOriginalArrayStructure(list->structure()))
        return false;
    for (unsigned index = list->length(); index--;) {
        JSValue listed = list->tryGetIndexQuickly(index);
        if (!listed || listed == child)
            return !!listed;
    }
    list->push(globalObject, child);
    return true;
}

void JSCommonJSModule::createChildrenArray(JSC::JSGlobalObject* globalObject)
{
    CellLocker threadLocker { this };
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer children;
    children.ensureCapacity(m_children.size());
    for (auto& child : m_children)
        children.append(child.get());
    if (children.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return;
    }
    JSArray* list = JSC::constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), children);
    RETURN_IF_EXCEPTION(scope, void());
    m_childrenValue.set(vm, this, list);
    WTF::Locker locker { cellLock() };
    m_children.clear();
}

size_t JSCommonJSModule::estimatedSize(JSC::JSCell* cell, JSC::VM& vm)
{
    auto* thisObject = uncheckedDowncast<JSCommonJSModule>(cell);
    SharedCellLocker threadLocker { thisObject };
    size_t additionalSize = 0;
    if (!thisObject->sourceCode.isNull() && !thisObject->sourceCode.view().isEmpty()) {
        additionalSize += thisObject->sourceCode.view().length();
        if (!thisObject->sourceCode.view().is8Bit()) {
            additionalSize *= 2;
        }
    }
    return Base::estimatedSize(cell, vm) + additionalSize;
}

void JSCommonJSModule::destroy(JSC::JSCell* cell)
{
    static_cast<JSCommonJSModule*>(cell)->JSCommonJSModule::~JSCommonJSModule();
}

struct RecordBesideModuleObject {
    uint32_t requestingCompiledModule { JSCommonJSModule::noCompiledModule };
    WTF::HashSet<uint32_t, WTF::IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> compiledModulesAmongChildren;
};

static WTF::Lock recordsBesideModuleObjectsLock;

static WTF::HashMap<const JSCommonJSModule*, RecordBesideModuleObject>& recordsBesideModuleObjects() WTF_REQUIRES_LOCK(recordsBesideModuleObjectsLock)
{
    static NeverDestroyed<WTF::HashMap<const JSCommonJSModule*, RecordBesideModuleObject>> records;
    return records;
}

uint32_t JSCommonJSModule::compiledModuleThatAsksByRecord() const
{
    WTF::Locker locker { recordsBesideModuleObjectsLock };
    return recordsBesideModuleObjects().find(this)->value.requestingCompiledModule;
}

void JSCommonJSModule::setRequestingCompiledModule(uint32_t module)
{
    WTF::Locker locker { recordsBesideModuleObjectsLock };
    hasRecordBesideCell = true;
    recordsBesideModuleObjects().ensure(this, [] { return RecordBesideModuleObject {}; }).iterator->value.requestingCompiledModule = module;
}

bool JSCommonJSModule::listsCompiledModuleAsChild(uint32_t module)
{
    WTF::Locker locker { recordsBesideModuleObjectsLock };
    hasRecordBesideCell = true;
    return recordsBesideModuleObjects().ensure(this, [] { return RecordBesideModuleObject {}; }).iterator->value.compiledModulesAmongChildren.add(module).isNewEntry;
}

void JSCommonJSModule::forgetCompiledModulesAmongChildren()
{
    if (!hasRecordBesideCell) [[likely]]
        return;
    WTF::Locker locker { recordsBesideModuleObjectsLock };
    recordsBesideModuleObjects().find(this)->value.compiledModulesAmongChildren.clear();
}

JSCommonJSModule::~JSCommonJSModule()
{
    if (!hasRecordBesideCell) [[likely]]
        return;
    WTF::Locker locker { recordsBesideModuleObjectsLock };
    recordsBesideModuleObjects().remove(this);
}

void populateESMExports(
    JSC::JSGlobalObject* globalObject,
    JSValue result,
    Vector<JSC::Identifier, 4>& exportNames,
    JSC::MarkedArgumentBuffer& exportValues,
    bool ignoreESModuleAnnotation,
    bool mayBeLazy)
{
    auto& vm = JSC::getVM(globalObject);
    const Identifier& esModuleMarker = JSC::Identifiers::__esModuleAtom();

    // Bun's interpretation of the "__esModule" annotation:
    //
    //   - If a "default" export does not exist OR the __esModule annotation is not present, then we
    //   set the default export to the exports object
    //
    //   - If a "default" export also exists, then we set the default export
    //   to the value of it (matching Babel behavior)
    //
    // https://stackoverflow.com/questions/50943704/whats-the-purpose-of-object-definepropertyexports-esmodule-value-0
    // https://github.com/nodejs/node/issues/40891
    // https://github.com/evanw/bundler-esm-cjs-tests
    // https://github.com/evanw/esbuild/issues/1591
    // https://github.com/oven-sh/bun/issues/3383
    //
    // Note that this interpretation is slightly different
    //
    //    -  We do not ignore when "type": "module" or when the file
    //       extension is ".mjs". Build tools determine that based on the
    //       caller's behavior, but in a JS runtime, there is only one ModuleNamespaceObject.
    //
    //       It would be possible to match the behavior at runtime, but
    //       it would need further engine changes which do not match the ES Module spec
    //
    //   -   We ignore the value of the annotation. We only look for the
    //       existence of the value being set. This is for performance reasons, but also
    //       this annotation is meant for tooling and the only usages of setting
    //       it to something that does NOT evaluate to "true" I could find were in
    //       unit tests of build tools. Happy to revisit this if users file an issue.
    bool needsToAssignDefault = true;
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (auto* exports = result.getObject()) {
        bool hasESModuleMarker = false;
        if (!ignoreESModuleAnnotation) {
            PropertySlot slot(exports, PropertySlot::InternalMethodType::VMInquiry, &vm);
            auto has = exports->getPropertySlot(globalObject, esModuleMarker, slot);
            RETURN_IF_EXCEPTION(scope, );
            if (has && !slot.isAccessor()) {
                JSValue value = slot.getValue(globalObject, esModuleMarker);
                CLEAR_IF_EXCEPTION(scope);
                if (!value.isUndefinedOrNull()) {
                    if (value.pureToBoolean() == TriState::True) {
                        hasESModuleMarker = true;
                    }
                }
            }
        }

        auto* structure = exports->structure();

        uint32_t size = structure->inlineSize() + structure->outOfLineSize();
        exportNames.reserveCapacity(size + 2);
        exportValues.ensureCapacity(size + 2);

        const Identifier& skippedKey = hasESModuleMarker ? esModuleMarker : JSC::Identifiers::defaultAtom();
        bool didFastEnumeration = tryFastEnumeration(vm, exports, [&](UniquedStringImpl* key, JSValue value) {
            if (key->isSymbol() || key == skippedKey)
                return;

            needsToAssignDefault = needsToAssignDefault && key != JSC::Identifiers::defaultAtom();

            exportNames.append(Identifier::fromUid(vm, key));
            exportValues.append(value);
        });

        if (hasESModuleMarker) {
            if (!didFastEnumeration) {
                JSC::PropertyNameArrayBuilder properties(vm, JSC::PropertyNameMode::Strings, JSC::PrivateSymbolMode::Exclude);
                exports->methodTable()->getOwnPropertyNames(exports, globalObject, properties, DontEnumPropertiesMode::Exclude);
                RETURN_IF_EXCEPTION(scope, );

                for (auto property : properties) {
                    if (property.isEmpty() || property.isNull() || property == esModuleMarker || property.isPrivateName() || property.isSymbol()) [[unlikely]]
                        continue;

                    // ignore constructor
                    if (property == JSC::Identifiers::constructorAtom())
                        continue;

                    JSC::PropertySlot slot(exports, PropertySlot::InternalMethodType::Get);
                    auto has = exports->getPropertySlot(globalObject, property, slot);
                    RETURN_IF_EXCEPTION(scope, );
                    if (!has) continue;

                    // Allow DontEnum properties which are not getter/setters
                    // https://github.com/oven-sh/bun/issues/4432
                    if (slot.attributes() & PropertyAttribute::DontEnum) {
                        if (!(slot.isValue() || slot.isCustom())) {
                            continue;
                        }
                    }

                    exportNames.append(property);

                    JSValue getterResult = mayBeLazy ? valueUnlessLintLazy(globalObject, exports, property, slot) : slot.getValue(globalObject, property);

                    // If it throws, we keep them in the exports list, but mark it as undefined
                    // This is consistent with what Node.js does.
                    if (scope.exception()) [[unlikely]] {
                        (void)scope.tryClearException();
                        getterResult = jsUndefined();
                    }

                    exportValues.append(getterResult);

                    needsToAssignDefault = needsToAssignDefault && property != JSC::Identifiers::defaultAtom();
                }
            }

        } else if (!didFastEnumeration) {
            JSC::PropertyNameArrayBuilder properties(vm, JSC::PropertyNameMode::Strings, JSC::PrivateSymbolMode::Exclude);
            exports->methodTable()->getOwnPropertyNames(exports, globalObject, properties, DontEnumPropertiesMode::Include);
            RETURN_IF_EXCEPTION(scope, );

            for (auto property : properties) {
                if (property.isEmpty() || property.isNull() || property == JSC::Identifiers::defaultAtom() || property.isPrivateName() || property.isSymbol()) [[unlikely]]
                    continue;

                // ignore constructor
                if (property == JSC::Identifiers::constructorAtom())
                    continue;

                JSC::PropertySlot slot(exports, PropertySlot::InternalMethodType::Get);
                auto has = exports->getPropertySlot(globalObject, property, slot);
                RETURN_IF_EXCEPTION(scope, );
                if (!has) continue;

                if (slot.attributes() & PropertyAttribute::DontEnum) {
                    // Allow DontEnum properties which are not getter/setters
                    // https://github.com/oven-sh/bun/issues/4432
                    if (!(slot.isValue() || slot.isCustom())) {
                        continue;
                    }
                }

                exportNames.append(property);

                JSValue getterResult = mayBeLazy ? valueUnlessLintLazy(globalObject, exports, property, slot) : slot.getValue(globalObject, property);

                // If it throws, we keep them in the exports list, but mark it as undefined
                // This is consistent with what Node.js does.
                if (scope.exception()) [[unlikely]] {
                    (void)scope.tryClearException();
                    getterResult = jsUndefined();
                }

                exportValues.append(getterResult);
            }
        }
    }

    if (needsToAssignDefault) {
        exportNames.append(JSC::Identifiers::defaultAtom());
        exportValues.append(result);
    }
}

void JSCommonJSModule::toSyntheticSource(JSC::JSGlobalObject* globalObject,
    const JSC::Identifier& moduleKey,
    Vector<JSC::Identifier, 4>& exportNames,
    JSC::MarkedArgumentBuffer& exportValues)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto result = this->exportsObject();
    RETURN_IF_EXCEPTION(scope, );

    RELEASE_AND_RETURN(scope, populateESMExports(globalObject, result, exportNames, exportValues, this->ignoreESModuleAnnotation));
}

void JSCommonJSModule::setExportsObject(JSC::JSValue exportsObject)
{
    this->putDirect(vm(), JSC::PropertyName(clientData(vm())->builtinNames().exportsPublicName()), exportsObject, 0);
}

Structure* createCommonJSModuleStructure(
    Zig::GlobalObject* globalObject)
{
    return JSCommonJSModule::createStructure(globalObject);
}

void JSCommonJSModule::setModuleGraph(JSC::VM& vm, JSModuleGraph* graph)
{
    if (!graph)
        return;
    ASSERT(!m_moduleGraph);
    m_moduleGraph.set(vm, this, graph);
    putDirect(vm, clientData(vm)->builtinNames().requireMapPrivateName(), graph->requireMap(),
        JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete | JSC::PropertyAttribute::DontEnum);
}

template<typename Visitor>
void JSCommonJSModule::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSCommonJSModule* thisObject = uncheckedDowncast<JSCommonJSModule>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    // Use appendHidden so it doesn't show up in the heap snapshot twice.
    visitor.appendHidden(thisObject->m_id);
    visitor.appendHidden(thisObject->m_filename);
    visitor.appendHidden(thisObject->m_dirname);
    visitor.appendHidden(thisObject->m_paths);
    visitor.appendHidden(thisObject->m_parentFilename);
    visitor.appendHidden(thisObject->m_overriddenParent);
    visitor.appendHidden(thisObject->m_overriddenCompile);
    visitor.appendHidden(thisObject->m_childrenValue);
    visitor.append(thisObject->m_moduleGraph);
    {
        WTF::Locker locker { thisObject->cellLock() };
        visitor.appendValues(thisObject->m_children.begin(), thisObject->m_children.size());
    }
}

DEFINE_VISIT_CHILDREN(JSCommonJSModule);

void JSCommonJSModule::analyzeHeap(JSCell* cell, HeapAnalyzer& analyzer)
{
    auto* thisObject = uncheckedDowncast<JSCommonJSModule>(cell);

    analyzer.setLabelForCell(cell, "Module (CommonJS)"_s);

    Base::analyzeHeap(cell, analyzer);
    auto& vm = cell->vm();
    auto& builtinNames = Bun::builtinNames(vm);
    if (auto* id = thisObject->m_id.get()) {
        analyzer.analyzePropertyNameEdge(cell, id, JSC::Identifiers::idAtom().impl());
    }

    if (thisObject->m_filename) {
        JSValue filename = thisObject->m_filename.get();
        if (filename.isCell()) {
            analyzer.analyzePropertyNameEdge(cell, filename.asCell(), builtinNames.filenamePublicName().impl());
        }
    }

    if (thisObject->m_dirname) {
        JSValue dirname = thisObject->m_dirname.get();
        if (dirname.isCell()) {
            analyzer.analyzePropertyNameEdge(cell, dirname.asCell(), builtinNames.dirnamePublicName().impl());
        }
    }

    if (thisObject->m_paths) {
        JSValue paths = thisObject->m_paths.get();
        if (paths.isCell()) {
            analyzer.analyzePropertyNameEdge(cell, paths.asCell(), builtinNames.pathsPublicName().impl());
        }
    }

    if (thisObject->m_overriddenParent) {
        JSValue overriddenParent = thisObject->m_overriddenParent.get();
        if (overriddenParent.isCell()) {
            const Identifier overriddenParentIdentifier = Identifier::fromString(vm, "parent"_s);
            analyzer.analyzePropertyNameEdge(cell, overriddenParent.asCell(), overriddenParentIdentifier.impl());
        }
    }

    if (thisObject->m_childrenValue) {
        JSValue childrenValue = thisObject->m_childrenValue.get();
        if (childrenValue.isCell()) {
            const Identifier childrenIdentifier = Identifier::fromString(vm, "children"_s);
            analyzer.analyzePropertyNameEdge(cell, childrenValue.asCell(), childrenIdentifier.impl());
        }
    }

    if (thisObject->m_overriddenCompile) {
        JSValue overriddenCompile = thisObject->m_overriddenCompile.get();
        if (overriddenCompile.isCell()) {
            const Identifier overriddenCompileIdentifier = Identifier::fromString(vm, "_compile"_s);
            analyzer.analyzePropertyNameEdge(cell, overriddenCompile.asCell(), overriddenCompileIdentifier.impl());
        }
    }
}

const JSC::ClassInfo JSCommonJSModule::s_info = { "Module"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSCommonJSModule) };
const JSC::ClassInfo RequireResolveFunctionPrototype::s_info = { "resolve"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(RequireResolveFunctionPrototype) };
const JSC::ClassInfo RequireFunctionPrototype::s_info = { "require"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(RequireFunctionPrototype) };

NEVER_INLINE EncodedJSValue finishRequireWithError(Zig::GlobalObject* globalObject, JSCommonJSModule* child, JSC::ThrowScope& throwScope, JSC::JSValue specifierValue)
{
    auto& vm = JSC::getVM(globalObject);
    JSC::JSValue exception = throwScope.exception();
    ASSERT(exception);
    // tryClearException() cannot clear a termination, and JSMap::remove with
    // it still pending does nothing.
    if (vm.hasPendingTerminationException()) [[unlikely]]
        RELEASE_AND_RETURN(throwScope, {});
    (void)throwScope.tryClearException();

    removeFromRequireMapAfterThrow(globalObject, child, specifierValue);
    RETURN_IF_EXCEPTION(throwScope, {});

    throwScope.throwException(globalObject, exception);
    RELEASE_AND_RETURN(throwScope, {});
}
#define REQUIRE_CJS_RETURN_IF_EXCEPTION      \
    if (throwScope.exception()) [[unlikely]] \
    return finishRequireWithError(globalObject, child, throwScope, specifierValue)

// $requireCommonJS(resolvedId, newModule, parentFilename, userArgumentCount, userOptions)
static ALWAYS_INLINE EncodedJSValue requireCommonJS(JSGlobalObject* lexicalGlobalObject, CallFrame* callframe)
{
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    ASSERT(callframe->argumentCount() == 5);
    // This is always a new JSCommonJSModule in its parent's Bun.ModuleGraph, so the cast cannot fail.
    JSCommonJSModule* child = uncheckedDowncast<JSCommonJSModule>(callframe->uncheckedArgument(1));
    JSValue specifierValue = callframe->uncheckedArgument(0);
    // If Module._resolveFilename is overridden, this could cause this to be a non-string
    WTF::String specifier = specifierValue.toWTFString(globalObject);
    REQUIRE_CJS_RETURN_IF_EXCEPTION;
    // If this.filename is overridden, this could cause this to be a non-string
    WTF::String referrer = callframe->uncheckedArgument(2).toWTFString(globalObject);
    REQUIRE_CJS_RETURN_IF_EXCEPTION;

    BunString referrerStr = Bun::toString(referrer);
    BunString typeAttributeStr = { BunStringTag::Dead };
    String typeAttribute = String();

    // We need to be able to wire in the "type" import attribute from bundled code..
    // So we do it via CommonJS require().
    // $argumentCount() always returns a Int32 JSValue
    int32_t userArgumentCount = callframe->argument(3).asInt32();
    // If they called require(id), skip the check for the type attribute
    if (userArgumentCount >= 2) [[unlikely]] {
        JSValue options = callframe->uncheckedArgument(4);
        if (options.isObject()) {
            JSObject* obj = options.getObject();
            // This getter is expensive and rare.
            auto typeValue = obj->getIfPropertyExists(globalObject, JSC::Identifiers::typeAtom());
            REQUIRE_CJS_RETURN_IF_EXCEPTION;
            if (typeValue) {
                if (typeValue.isString()) {
                    typeAttribute = typeValue.toWTFString(globalObject);
                    REQUIRE_CJS_RETURN_IF_EXCEPTION;
                    typeAttributeStr = Bun::toString(typeAttribute);
                }
            }
        }
    }

    // An ES module of an executable runs here. A stack that is taken meanwhile lists the function that loads an ES module from disk.
    if (Bun::hasCompiledModules() && !child->moduleGraph()) [[unlikely]] {
        String requesterPath = Bun::requesterForRequire(child, referrer);
        JSC::AOT::ModuleRequesterScope requesterScope(globalObject, requesterPath);
        JSObject* loader = Bun::loaderOfCompiledESModule(globalObject, specifier, !typeAttribute.isEmpty());
        REQUIRE_CJS_RETURN_IF_EXCEPTION;
        if (loader)
            callframe->setCallee(loader);
    }

    // Load the module
    JSValue fetchResult = Bun::fetchCommonJSModule(
        globalObject,
        child,
        specifierValue,
        specifier,
        &referrerStr,
        typeAttribute.isEmpty()
            ? nullptr
            : &typeAttributeStr);
    REQUIRE_CJS_RETURN_IF_EXCEPTION;
    RELEASE_AND_RETURN(throwScope, JSValue::encode(fetchResult));
}

// What overridableRequire() does with the namespace object of an ES module.
static JSValue exportsOfRequiredNamespace(JSGlobalObject* globalObject, JSValue moduleNamespace)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue moduleExports = jsUndefined();
    JSValue esModule = moduleNamespace.get(globalObject, JSC::Identifiers::__esModuleAtom());
    if (scope.exception())
        esModule = jsUndefined();
    else
        moduleExports = moduleNamespace.get(globalObject, Identifier::fromString(vm, "module.exports"_s));
    if (scope.exception())
        moduleExports = jsUndefined();
    TRY_CLEAR_EXCEPTION(scope, {});
    if (esModule.isUndefined()) {
        PutPropertySlot slot(moduleNamespace);
        moduleNamespace.put(globalObject, JSC::Identifiers::__esModuleAtom(), jsBoolean(true), slot);
        TRY_CLEAR_EXCEPTION(scope, {});
    }
    return moduleExports.isUndefinedOrNull() ? moduleNamespace : moduleExports;
}

// JSMap::set() would inline 4 KB. Only for threads: other programs do not pay for the call.
static void addToRequireMap(JSGlobalObject* globalObject, JSMap* requireMap, JSValue key, JSValue module)
{
    JSC__JSMap__set(requireMap, globalObject, JSValue::encode(key), JSValue::encode(module));
}

// Waits for the thread that is loading an entry of the require map. Undefined if that has failed, or if none has begun.
static JSValue waitForRequireMapEntry(Zig::GlobalObject* globalObject, JSValue id, JSValue entry)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* module = dynamicDowncast<JSCommonJSModule>(entry);
    if (!module)
        return entry;
    if (SharedCellLocker threadLocker { module }; !module->hasEvaluated && !module->sourceCode.isNull())
        return jsUndefined();

    Identifier key = id.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    ModuleClaim::waitFor(vm, pathToClaim(globalObject, module->moduleGraph(), key).impl());
    RETURN_IF_EXCEPTION(scope, {});
    JSValue entryNow = requireMapOf(globalObject, module->moduleGraph())->get(globalObject, id);
    RETURN_IF_EXCEPTION(scope, {});
    return entryNow == entry ? entry : jsUndefined();
}

// Also does the steps of overridableRequire() that have to be under the claim: it adds the new module to the require map, or
// returns the entry that has got there first, and it loads an ES module.
static NEVER_INLINE EncodedJSValue requireCommonJSWithThreads(Zig::GlobalObject* globalObject, CallFrame* callframe)
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    JSValue specifierValue = callframe->uncheckedArgument(0);
    if (callframe->argumentCount() == 2)
        RELEASE_AND_RETURN(throwScope, JSValue::encode(waitForRequireMapEntry(globalObject, specifierValue, callframe->uncheckedArgument(1))));
    auto* child = uncheckedDowncast<JSCommonJSModule>(callframe->uncheckedArgument(1));
    JSMap* requireMap = requireMapOf(globalObject, child->moduleGraph());

    ModuleClaim claim;
    claimPath(globalObject, child->moduleGraph(), claim, specifierValue);
    RETURN_IF_EXCEPTION(throwScope, {});
    JSValue result = requireMap->get(globalObject, specifierValue);
    RETURN_IF_EXCEPTION(throwScope, {});
    if (auto* existing = dynamicDowncast<JSCommonJSModule>(result)) {
        existing->load(vm, globalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
    } else if (!result.toBoolean(globalObject)) {
        addToRequireMap(globalObject, requireMap, specifierValue, child);
        RETURN_IF_EXCEPTION(throwScope, {});
        ModuleLocker moduleLocker;
        result = JSValue::decode(requireCommonJS(globalObject, callframe));
        RETURN_IF_EXCEPTION(throwScope, {});
        if (result.isNumber()) {
            JSValue moduleNamespace = JSValue::decode(loadESModuleSync(globalObject, specifierValue, child));
            REQUIRE_CJS_RETURN_IF_EXCEPTION;
            JSValue exports = exportsOfRequiredNamespace(globalObject, moduleNamespace);
            RETURN_IF_EXCEPTION(throwScope, {});
            PutPropertySlot slot(child);
            JSValue(child).put(globalObject, WebCore::builtinNames(vm).exportsPublicName(), exports, slot);
            RETURN_IF_EXCEPTION(throwScope, {});
        }
    }
    claim.finish(vm);
    RETURN_IF_EXCEPTION(throwScope, {});
    return JSValue::encode(result);
}
#undef REQUIRE_CJS_RETURN_IF_EXCEPTION

JSC_DEFINE_HOST_FUNCTION(jsFunctionRequireCommonJS, (JSGlobalObject * globalObject, CallFrame* callframe))
{
    if (threadsEnabled()) [[unlikely]]
        return requireCommonJSWithThreads(uncheckedDowncast<Zig::GlobalObject>(globalObject), callframe);
    return requireCommonJS(globalObject, callframe);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionRequireNativeModule, (JSGlobalObject * lexicalGlobalObject, CallFrame* callframe))
{
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    JSValue specifierValue = callframe->argument(0);
    WTF::String specifier = specifierValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});
    ErrorableResolvedSource res;
    BunString specifierStr = Bun::toString(specifier);
    auto result = fetchBuiltinModuleWithoutResolution(globalObject, &specifierStr, &res);
    RETURN_IF_EXCEPTION(throwScope, {});
    if (result.kind == BuiltinModule::Kind::Exports) {
        return JSC::JSValue::encode(result.exports);
    }
    throwScope.assertNoExceptionExceptTermination();
    return throwVMError(globalObject, throwScope, "Failed to fetch builtin module"_s);
}

// require("bun:test") when the name is known only at run time: what Bun.jest(filename) answers.
JSC_DEFINE_HOST_FUNCTION(jsFunctionRequireTestModule, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    static constexpr auto specifier = "bun:test"_s;
    if (Bun__throwIfModuleIsRemoved(globalObject, static_cast<uint16_t>(Bun::Feature::Test), specifier.characters(), specifier.length(), ErrorCode::MODULE_NOT_FOUND)) [[unlikely]]
        return {};
    // `Bun` lists a member from when it is first read, and this call stands for `Bun.jest(filename)`.
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    defaultGlobalObject(globalObject)->bunObject()->get(globalObject, Identifier::fromString(vm, "jest"_s));
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, (JSC::callRemovable<Bun::Feature::Test, JSC::RemovedFeatureStub::Abort, Bun::Bindgen::Generated::Jest::jsJest>(globalObject, callFrame)));
}

void RequireResolveFunctionPrototype::finishCreation(JSC::VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));

    Bun::reifyStaticPropertyTable(vm, info(), RequireResolveFunctionPrototypeValues, *this);
    Bun::putToStringTagWithoutTransition(vm, this, info());
}

// The object of a module that is required is made before its source is known. Behind the path, the key that `__dirname` was taken from can have a query with a separator in it.
static void leaveQueryOutOfDirname(Zig::GlobalObject* globalObject, JSCommonJSModule* module)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* filename = dynamicDowncast<JSString>(module->filename());
    const WTF::String& url = module->sourceCode.provider()->sourceURL();
    if (!filename || url.isEmpty() || filename->length() <= url.length()) [[likely]]
        return;
    WTF::String path { filename->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, void());
    size_t index = url.reverseFind(PLATFORM_SEP);
    if (index == WTF::notFound || !path.startsWith(url) || path.find(PLATFORM_SEP, url.length()) == WTF::notFound)
        return;
    JSString* dirname = JSC::jsSubstring(globalObject, filename, 0, index);
    RETURN_IF_EXCEPTION(scope, void());
    module->m_dirname.set(vm, module, dirname);
}

void JSCommonJSModule::evaluate(
    Zig::GlobalObject* globalObject,
    const WTF::String& key,
    ResolvedSource& source,
    bool isBuiltIn)
{
    auto& vm = JSC::getVM(globalObject);

    if (globalObject->hasOverriddenModuleWrapper) [[unlikely]] {
        auto string = source.source_code.transferToWTFString();
        auto trimStart = string.find('\n');
        if (trimStart != WTF::notFound) {
            string = makeString(
                globalObject->m_moduleWrapperStart,
                string.substring(trimStart, string.length() - trimStart - 4),
                globalObject->m_moduleWrapperEnd);
        }
        source.source_code = Bun::toStringRef(string);
        // The wrapper is a JavaScript value.
        source.is_static = false;
    }

    auto sourceProvider = Zig::SourceProvider::create(globalObject, source, JSC::SourceProviderSourceType::Program, isBuiltIn);
    this->ignoreESModuleAnnotation = source.tag == ResolvedSourceTagPackageJSONTypeModule;
    if (!isBuiltIn && !globalObject->hasOverriddenModuleWrapper && Bun::IsolatedModuleCache::canUse(vm, globalObject->bunVM())) {
        Bun::IsolatedModuleCache::insertIfAbsent(vm, key, sourceProvider.get());
        Bun::IsolatedModuleCache::didLoadInGraph(globalObject, moduleGraph(), key);
    }
    CellLocker threadLocker { this };
    if (this->hasEvaluated)
        return;

    this->sourceCode = JSC::SourceCode(WTF::move(sourceProvider));

    auto scope = DECLARE_THROW_SCOPE(vm);
    leaveQueryOutOfDirname(globalObject, this);
    RETURN_IF_EXCEPTION(scope, void());
    scope.release();
    evaluateCommonJSModuleOnce(vm, globalObject, this, this->m_dirname.get(), this->m_filename.get());
}

void JSCommonJSModule::evaluate(
    Zig::GlobalObject* globalObject,
    Ref<JSC::SourceProvider>&& sourceProvider,
    bool ignoreESModuleAnnotation)
{
    auto& vm = JSC::getVM(globalObject);
    this->ignoreESModuleAnnotation = ignoreESModuleAnnotation;
    CellLocker threadLocker { this };
    if (this->hasEvaluated)
        return;
    this->sourceCode = JSC::SourceCode(WTF::move(sourceProvider));

    auto scope = DECLARE_THROW_SCOPE(vm);
    leaveQueryOutOfDirname(globalObject, this);
    RETURN_IF_EXCEPTION(scope, void());
    scope.release();
    evaluateCommonJSModuleOnce(vm, globalObject, this, this->m_dirname.get(), this->m_filename.get());
}

void JSCommonJSModule::evaluateWithPotentiallyOverriddenCompile(
    Zig::GlobalObject* globalObject,
    const WTF::String& key,
    JSValue keyJSString,
    ResolvedSource& source)
{
    if (JSValue compileFunction = this->m_overriddenCompile.get()) {
        auto& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSC::CallData callData = JSC::getCallData(compileFunction);
        if (callData.type == JSC::CallData::Type::None) {
            throwTypeError(globalObject, scope, "module._compile is not a function"_s);
            return;
        }
        WTF::String sourceString = source.source_code.transferToWTFString();
        // Remove the wrapper from the source string, since the transpiler has added it.
        auto trimStart = sourceString.find('\n');
        WTF::String sourceStringWithoutWrapper;
        if (trimStart != WTF::notFound) {
            auto wrapperStart = globalObject->m_moduleWrapperStart;
            auto wrapperEnd = globalObject->m_moduleWrapperEnd;
            sourceStringWithoutWrapper = sourceString.substring(trimStart, sourceString.length() - trimStart - 4);
        } else {
            sourceStringWithoutWrapper = sourceString;
        }
        RETURN_IF_EXCEPTION(scope, );

        // _compile(source, filename)
        MarkedArgumentBuffer arguments;
        arguments.append(jsString(vm, sourceStringWithoutWrapper.impl()));
        arguments.append(keyJSString);
        JSC::profiledCall(globalObject, ProfilingReason::API, compileFunction, callData, this, arguments);
        RETURN_IF_EXCEPTION(scope, );
        return;
    }
    this->evaluate(globalObject, key, source, false);
}

static void applyOverriddenModuleWrapper(Zig::GlobalObject* globalObject, ResolvedSource& source)
{
    auto concat = makeString(
        globalObject->m_moduleWrapperStart,
        source.source_code.transferToWTFString(),
        globalObject->m_moduleWrapperEnd);
    source.source_code = Bun::toStringRef(concat);
    // The wrapper is a JavaScript value.
    source.is_static = false;
}

// Only with threads. Between the fetch of an imported file and the making of its record, another thread may delete its module
// from the require map, or run it, which removes one that throws.
struct KeptCommonJSText {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(KeptCommonJSText);

    // A module that has begun to run has no text, so then this takes what the fetch did not use. Null if there is none.
    static NEVER_INLINE std::unique_ptr<KeptCommonJSText> create(JSCommonJSModule* fetched, JSC::SourceProvider* unusedProvider, ResolvedSource* unusedSource)
    {
        auto kept = makeUnique<KeptCommonJSText>();
        kept->ignoreESModuleAnnotation = fetched->ignoreESModuleAnnotation;
        {
            SharedCellLocker threadLocker { fetched };
            kept->provider = unusedProvider ? unusedProvider : fetched->sourceCode.provider();
        }
        if (kept->provider)
            return kept;
        if (!unusedSource)
            return nullptr;
        kept->source.source_code = Bun::toStringRef(unusedSource->source_code.transferToWTFString());
        kept->source.source_url = Bun::toStringRef(unusedSource->source_url.transferToWTFString());
        kept->source.origin_path = Bun::toStringRef(unusedSource->origin_path.transferToWTFString());
        kept->source.isCommonJSModule = unusedSource->isCommonJSModule;
        kept->source.tag = unusedSource->tag;
        kept->source.already_bundled = unusedSource->already_bundled;
        kept->source.depends_on_more_than_source = unusedSource->depends_on_more_than_source;
        kept->source.is_static = unusedSource->is_static;
        return kept;
    }

    NEVER_INLINE ~KeptCommonJSText() {}

    NEVER_INLINE JSC::SourceProvider* providerToRunAgain(Zig::GlobalObject* globalObject)
    {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        if (thrown && (!thrown.isCell() || thrownCell)) {
            scope.throwException(globalObject, thrown);
            return nullptr;
        }
        if (!provider) {
            if (globalObject->hasOverriddenModuleWrapper)
                applyOverriddenModuleWrapper(globalObject, source);
            provider = Zig::SourceProvider::create(globalObject, source, JSC::SourceProviderSourceType::Program, false);
        }
        return provider.get();
    }

    NEVER_INLINE void addModuleAgain(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSString* key)
    {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        providerToRunAgain(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        scope.release();
        createCommonJSModule(globalObject, graph, key, *provider, ignoreESModuleAnnotation);
    }

    RefPtr<JSC::SourceProvider> provider;
    // Not a provider yet, because making one replaces the coverage data and the source map of the module that has run.
    ResolvedSource source {};
    JSValue thrown;
    JSC::Weak<JSCell> thrownCell;
    // Without threads the fetch would have had a provider of its own, which runs once even in a cycle.
    bool standsInForProvider { false };
    bool ignoreESModuleAnnotation { false };
};

static bool isReplacedByProgram(Zig::GlobalObject* globalObject, JSValue entry)
{
    // Threads find the one module of a file in the require map.
    if (threadsEnabled() && globalObject->vm().group()->hasThreads()) [[unlikely]]
        return false;
    return entry && !dynamicDowncast<JSCommonJSModule>(entry) && entry.toBoolean(globalObject);
}

static JSCommonJSModule* createModuleObjectForImport(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSValue entry, JSString* id, JSString* filename, Ref<JSC::SourceProvider>&& sourceProvider, bool addsToRequireMap = true)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    WTF::String path { filename->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, nullptr);
    // Behind the path, `filename` can have a query with a separator in it.
    if (const WTF::String& url = sourceProvider->sourceURL(); !url.isEmpty() && path.startsWith(url))
        path = url;
    size_t index = path.reverseFind(PLATFORM_SEP, path.length());
    JSString* dirname = jsEmptyString(vm);
    if (index != WTF::notFound) {
        dirname = JSC::jsSubstring(globalObject, filename, 0, index);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    auto* moduleObject = JSCommonJSModule::create(
        vm,
        globalObject->CommonJSModuleObjectStructure(),
        id, filename, dirname, JSC::SourceCode(WTF::move(sourceProvider)), graph);
    moduleObject->putDirect(vm,
        WebCore::clientData(vm)->builtinNames().exportsPublicName(),
        JSC::constructEmptyObject(globalObject, globalObject->objectPrototype()), 0);

    if (addsToRequireMap && !isReplacedByProgram(globalObject, entry)) [[likely]] {
        requireMapOf(globalObject, graph)->set(globalObject, filename, moduleObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return moduleObject;
}

// Each thread fetches a file for itself, and they find its one module in the require map. Where the data of a typed require has
// that place, they find it on the data's module.
static void setModuleBehindData(VM& vm, JSCommonJSModule* data, JSCommonJSModule* module)
{
    if (!data || !threadsEnabled()) [[likely]]
        return;
    // The file can assign to module.filename.
    if (module)
        module->putDirect(vm, WebCore::builtinNames(vm).pathPrivateName(), module->filename(), 0);
    data->putDirect(vm, WebCore::builtinNames(vm).dataPrivateName(), module ? module : jsUndefined(), 0);
}

static JSCommonJSModule* moduleBehindData(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSCommonJSModule* data, JSString* key)
{
    auto& vm = JSC::getVM(globalObject);
    JSValue value = vm.group()->hasThreads() ? data->getDirect(vm, WebCore::builtinNames(vm).dataPrivateName()) : JSValue();
    auto* module = value ? dynamicDowncast<JSCommonJSModule>(value) : nullptr;
    // The same data can be under two keys, or in the require.cache of two graphs.
    return module && module->moduleGraph() == graph && JSValue::strictEqual(globalObject, module->getDirect(vm, WebCore::builtinNames(vm).pathPrivateName()), key) ? module : nullptr;
}

static JSC::SourceCode commonJSModuleSyntheticSourceCode(const SourceOrigin& sourceOrigin, const WTF::String& sourceURL, JSModuleGraph*, bool ignoreESModuleAnnotation, RefPtr<JSC::SourceProvider>&&, std::unique_ptr<KeptCommonJSText>&&);

static JSString* requireMapKeyOfImport(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSString* moduleKey)
{
    auto& keys = keysOfFileURLsOf(globalObject, graph);
    if (keys.isEmpty()) [[likely]]
        return moduleKey;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    WTF::String key { moduleKey->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, nullptr);
    auto found = keys.find(key);
    return found == keys.end() ? moduleKey : JSC::jsString(globalObject->vm(), key.left(found->value.pathLength).releaseImpl());
}

// Each thread fetches a file for itself. Only the first makes a provider, since another would replace its source map and coverage data.
static NEVER_INLINE std::optional<JSC::SourceCode> findFetchedCommonJSModule(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSString* key, ResolvedSource& source, ModuleClaim& claim)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    key = requireMapKeyOfImport(globalObject, graph, key);
    RETURN_IF_EXCEPTION(scope, {});
    claimPathWithThreads(globalObject, graph, claim, key);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue entry = requireMapOf(globalObject, graph)->get(globalObject, key);
    RETURN_IF_EXCEPTION(scope, {});
    auto* module = dynamicDowncast<JSCommonJSModule>(entry);
    const bool isBehindData = module && module->holdsDataOfTypedRequire;
    if (isBehindData) {
        module = moduleBehindData(globalObject, graph, module, key);
        RETURN_IF_EXCEPTION(scope, {});
    }
    if (!module)
        return {};

    WTF::String sourceURL = source.source_url.toWTFString();
    module->ignoreESModuleAnnotation = source.tag == ResolvedSourceTagPackageJSONTypeModule;
    auto text = KeptCommonJSText::create(module, nullptr, isBehindData || !claim.isCyclic() ? &source : nullptr);
    if (text)
        text->standsInForProvider = isBehindData;
    return commonJSModuleSyntheticSourceCode(Zig::toSourceOrigin(sourceURL, false), sourceURL, graph, module->ignoreESModuleAnnotation, nullptr, WTF::move(text));
}

std::optional<JSC::SourceCode> createCommonJSModule(
    Zig::GlobalObject* globalObject,
    JSModuleGraph* graph,
    JSString* requireMapKey,
    ResolvedSource& source,
    bool isBuiltIn)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool ignoreESModuleAnnotation = source.tag == ResolvedSourceTagPackageJSONTypeModule;

    ModuleLocker moduleLocker;
    ModuleClaim claim;
    if (threadsEnabled() && !isBuiltIn && vm.group()->hasThreads()) [[unlikely]] {
        auto code = findFetchedCommonJSModule(globalObject, graph, requireMapKey, source, claim);
        RETURN_IF_EXCEPTION(scope, {});
        if (code)
            return code;
    }

    if (globalObject->hasOverriddenModuleWrapper) [[unlikely]]
        applyOverriddenModuleWrapper(globalObject, source);

    auto sourceProvider = Zig::SourceProvider::create(globalObject, source, JSC::SourceProviderSourceType::Program, isBuiltIn);
    if (!isBuiltIn && !globalObject->hasOverriddenModuleWrapper && Bun::IsolatedModuleCache::canUse(vm, globalObject->bunVM())) {
        WTF::String sourceURL = sourceProvider->sourceURL();
        Bun::IsolatedModuleCache::insertIfAbsent(vm, sourceURL, sourceProvider.get());
        Bun::IsolatedModuleCache::didLoadInGraph(globalObject, graph, sourceURL);
    }
    RELEASE_AND_RETURN(scope, createCommonJSModule(globalObject, graph, requireMapKey, WTF::move(sourceProvider), ignoreESModuleAnnotation));
}

// The module is the entry for the record's key in the require cache of the loader that fetched
// it: `graph`'s, or the global object's.
static JSC::SourceCode commonJSModuleSyntheticSourceCode(const SourceOrigin& sourceOrigin, const WTF::String& sourceURL, JSModuleGraph* graph, bool ignoreESModuleAnnotation, RefPtr<JSC::SourceProvider>&& sourceProvider, std::unique_ptr<KeptCommonJSText>&& text)
{
    JSC::SourceCode code(
        JSC::SyntheticSourceProvider::createWithLazyExports(
            [graph = JSC::Weak<JSModuleGraph>(graph), ignoreESModuleAnnotation, sourceProvider = WTF::move(sourceProvider), runningModule = static_cast<JSCommonJSModule*>(nullptr), unusedProvider = RefPtr<JSC::SourceProvider>(), text = WTF::move(text)](JSC::JSGlobalObject* lexicalGlobalObject,
                const JSC::Identifier& moduleKey,
                Vector<JSC::Identifier, 4>& exportNames,
                JSC::MarkedArgumentBuffer& exportValues) mutable -> JSObject* {
                auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
                auto& vm = JSC::getVM(globalObject);
                auto scope = DECLARE_THROW_SCOPE(vm);
                RefPtr<JSC::SourceProvider> provider = WTF::move(sourceProvider);

                JSValue keyValue = identifierToJSValue(vm, moduleKey);
                auto& keys = keysOfFileURLsOf(globalObject, graph.get());
                if (ModuleLocker moduleLocker; !keys.isEmpty()) [[unlikely]] {
                    const WTF::String& key = moduleKey.string();
                    if (auto found = keys.find(key); found != keys.end()) {
                        keyValue = JSC::jsString(vm, key.left(found->value.pathLength).releaseImpl());
                        found->value.hasRun = true;
                    }
                }
                // Nothing evaluates in a disposed Bun.ModuleGraph: a module that had not run yet never does.
                // (The graph's loader, which is evaluating this, keeps the graph alive.)
                Bun::throwIfModuleGraphDisposed(globalObject, scope, graph.get());
                RETURN_IF_EXCEPTION(scope, nullptr);
                // The loader reaches this from its pipeline, which carries no async context:
                // the module's code runs in its graph's (what it opens is the graph's).
                ModuleGraphContextScope graphContext(globalObject, graph.get());
                ModuleClaim claim;
                if (threadsEnabled()) [[unlikely]] {
                    claimPathWithThreads(globalObject, graph.get(), claim, keyValue);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                }
                JSMap* requireMap = requireMapOf(globalObject, graph.get());
                JSValue entry = requireMap->get(globalObject, keyValue);
                RETURN_IF_EXCEPTION(scope, nullptr);
                const bool standsInForProvider = text && std::exchange(text->standsInForProvider, false);
                const bool mayRunText = text && (standsInForProvider || !claim.isCyclic()) && vm.group()->hasThreads();
                if (standsInForProvider && entry.isUndefined()) [[unlikely]] {
                    provider = text->providerToRunAgain(globalObject);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                } else if (mayRunText && entry.isUndefined()) [[unlikely]] {
                    text->addModuleAgain(globalObject, graph.get(), asString(keyValue));
                    RETURN_IF_EXCEPTION(scope, nullptr);
                    entry = requireMap->get(globalObject, keyValue);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                }

                auto* dataOfTypedRequire = dynamicDowncast<JSCommonJSModule>(entry);
                if (dataOfTypedRequire && dataOfTypedRequire->holdsDataOfTypedRequire) [[unlikely]]
                    entry = jsUndefined();
                else
                    dataOfTypedRequire = nullptr;

                if (dataOfTypedRequire && threadsEnabled()) [[unlikely]] {
                    auto* module = moduleBehindData(globalObject, graph.get(), dataOfTypedRequire, asString(keyValue));
                    RETURN_IF_EXCEPTION(scope, nullptr);
                    if (module) {
                        entry = module;
                        // If it was made last, the file's source map goes with it.
                        if (provider)
                            unusedProvider = WTF::move(provider);
                    }
                }

                if (runningModule && !dynamicDowncast<JSCommonJSModule>(entry)) [[unlikely]]
                    entry = runningModule;

                if (mayRunText && !provider && !dynamicDowncast<JSCommonJSModule>(entry)) [[unlikely]] {
                    provider = text->providerToRunAgain(globalObject);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                }

                // The loader can have the text of several files before the first of them runs, and that one may delete this one from
                // require.cache, or replace it. If its require() of this one threw, the import gets an empty namespace.
                bool runsAnew = !dynamicDowncast<JSCommonJSModule>(entry) && provider;
                bool keepsEntry = dataOfTypedRequire || isReplacedByProgram(globalObject, entry);
                if (runsAnew && !dataOfTypedRequire && !mayRunText) [[unlikely]] {
                    if (JSMap* files = filesThatThrew(vm, requireMap)) {
                        runsAnew = !files->remove(globalObject, keyValue);
                        RETURN_IF_EXCEPTION(scope, nullptr);
                    }
                }
                if (runsAnew) [[unlikely]] {
                    JSString* filename = keyValue.toString(globalObject);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                    auto* moduleObject = createModuleObjectForImport(globalObject, graph.get(), entry, filename, filename, provider.releaseNonNull(), !dataOfTypedRequire);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                    moduleObject->ignoreESModuleAnnotation = ignoreESModuleAnnotation;
                    entry = moduleObject;
                    setModuleBehindData(vm, dataOfTypedRequire, moduleObject);
                }

                if (entry) {
                    if (auto* moduleObject = dynamicDowncast<JSCommonJSModule>(entry)) {
                        if (!moduleObject->hasEvaluated) {
                            JSC::EnsureStillAliveScope keepAlive(moduleObject);
                            runningModule = moduleObject;
                            auto fileEnds = WTF::makeScopeExit([&] { runningModule = nullptr; });
                            FileOfLoaderScope fileOfLoader(globalObject, graph.get());
                            if (JSObject* hook = globalObject->diagnosticsHook(DiagnosticsHook::ModuleRequire); hook && !moduleObject->sourceCode.isNull()) [[unlikely]] {
                                MarkedArgumentBuffer arguments;
                                arguments.append(moduleObject);
                                arguments.append(moduleObject->m_filename.get());
                                JSC::call(globalObject, hook, JSC::getCallData(hook), jsUndefined(), arguments);
                            } else {
                                evaluateCommonJSModuleOnce(
                                    vm,
                                    globalObject,
                                    moduleObject,
                                    moduleObject->m_dirname.get(),
                                    moduleObject->m_filename.get());
                            }
                            if (auto exception = scope.exception()) {
                                setModuleBehindData(vm, dataOfTypedRequire, nullptr);
                                if (vm.hasPendingTerminationException()) [[unlikely]]
                                    return nullptr;
                                (void)scope.tryClearException();
                                if (text) {
                                    text->thrown = exception->value();
                                    text->thrownCell = JSC::Weak<JSCell>(text->thrown.isCell() ? text->thrown.asCell() : nullptr);
                                }

                                // On error, remove the module from the require map
                                // so that it can be re-evaluated on the next require.
                                if (!keepsEntry)
                                    JSC__JSMap__remove(requireMap, globalObject, JSValue::encode(moduleObject->filename()));
                                RETURN_IF_EXCEPTION(scope, nullptr);

                                scope.throwException(globalObject, exception);
                                return nullptr;
                            }
                        }

                        // The registry entry keeps this function alive, and the loader can ask for the record twice.
                        if (text && !claim.isCyclic()) [[unlikely]]
                            text = nullptr;
                        claim.finish(vm);
                        RETURN_IF_EXCEPTION(scope, nullptr);
                        JSValue exports = moduleObject->exportsObject();
                        RETURN_IF_EXCEPTION(scope, nullptr);
                        populateESMExports(globalObject, exports, exportNames, exportValues, moduleObject->ignoreESModuleAnnotation, true);
                        RETURN_IF_EXCEPTION(scope, nullptr);
                        for (size_t i = 0; i < exportValues.size(); ++i) {
                            if (!exportValues.at(i)) [[unlikely]]
                                return exports.getObject();
                        }
                    }
                } else {
                    // require map was cleared of the entry
                }
                return nullptr;
            },
            sourceOrigin,
            sourceURL));
    if (threadsEnabled()) [[unlikely]]
        static_cast<JSC::SyntheticSourceProvider*>(code.provider())->setServesOneEntry();
    return code;
}

std::optional<JSC::SourceCode> createCommonJSModule(
    Zig::GlobalObject* globalObject,
    JSModuleGraph* graph,
    JSC::JSString* requireMapKey,
    Ref<JSC::SourceProvider>&& sourceProvider,
    bool ignoreESModuleAnnotation)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    WTF::String sourceURL = sourceProvider->sourceURL();
    SourceOrigin sourceOrigin = sourceProvider->sourceOrigin();

    ModuleLocker moduleLocker;
    requireMapKey = requireMapKeyOfImport(globalObject, graph, requireMapKey);
    RETURN_IF_EXCEPTION(scope, {});
    ModuleClaim claim;
    claimPath(globalObject, graph, claim, requireMapKey);
    RETURN_IF_EXCEPTION(scope, {});
    JSMap* requireMap = requireMapOf(globalObject, graph);
    JSValue entry = requireMap->get(globalObject, requireMapKey);
    RETURN_IF_EXCEPTION(scope, {});

    if (JSMap* files = filesThatThrew(vm, requireMap)) [[unlikely]] {
        files->remove(globalObject, requireMapKey);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // If this one holds the data of a typed require(), the generator makes the module object of the import.
    auto* moduleObject = entry ? dynamicDowncast<JSCommonJSModule>(entry) : nullptr;
    if (!moduleObject) {
        JSString* filename = requireMapKey;
        // The process's entry point is module "."; a graph has no such module.
        if (!graph && requireMap->size() == 0 && !hasLoadedCompiledCommonJSModule(globalObject)) {
            requireMapKey = JSC::jsString(vm, WTF::String("."_s).releaseImpl());
        }

        moduleObject = createModuleObjectForImport(globalObject, graph, entry, requireMapKey, filename, sourceProvider.copyRef());
        RETURN_IF_EXCEPTION(scope, {});
    }

    moduleObject->ignoreESModuleAnnotation = ignoreESModuleAnnotation;
    if (!threadsEnabled() || !vm.group()->hasThreads()) [[likely]]
        moduleObject->isAwaitedByImport = true;

    std::unique_ptr<KeptCommonJSText> text;
    if (threadsEnabled()) [[unlikely]] {
        text = KeptCommonJSText::create(moduleObject, sourceProvider.ptr(), nullptr);
        if (moduleObject->holdsDataOfTypedRequire && vm.group()->hasThreads()) {
            auto* behindData = moduleBehindData(globalObject, graph, moduleObject, requireMapKey);
            RETURN_IF_EXCEPTION(scope, {});
            // Already now, for findFetchedCommonJSModule() on other threads.
            if (!behindData) {
                behindData = createModuleObjectForImport(globalObject, graph, entry, requireMapKey, requireMapKey, sourceProvider.copyRef(), false);
                RETURN_IF_EXCEPTION(scope, {});
                behindData->ignoreESModuleAnnotation = ignoreESModuleAnnotation;
                setModuleBehindData(vm, moduleObject, behindData);
                text->standsInForProvider = true;
                return commonJSModuleSyntheticSourceCode(sourceOrigin, sourceURL, graph, ignoreESModuleAnnotation, nullptr, WTF::move(text));
            }
        }
    }
    return commonJSModuleSyntheticSourceCode(sourceOrigin, sourceURL, graph, ignoreESModuleAnnotation, WTF::move(sourceProvider), WTF::move(text));
}

JSObject* JSCommonJSModule::createBoundRequireFunction(VM& vm, JSGlobalObject* lexicalGlobalObject, const WTF::String& pathString, JSModuleGraph* graph, JSCommonJSModule* requestingModule)
{
    ASSERT(!pathString.startsWith("file://"_s));

    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSString* filename = JSC::jsStringWithCache(vm, pathString.impl());
    auto index = pathString.reverseFind(PLATFORM_SEP, pathString.length());
    JSString* dirname;
    if (index != WTF::notFound) {
        dirname = JSC::jsSubstring(globalObject, filename, 0, index);
        RETURN_IF_EXCEPTION(scope, nullptr);
    } else {
        dirname = jsEmptyString(vm);
    }

    auto moduleObject = requestingModule ? requestingModule : Bun::JSCommonJSModule::create(vm, globalObject->CommonJSModuleObjectStructure(), filename, filename, dirname, SourceCode(), graph);

    SourceCode requireSourceCode = makeSource("require"_s, SourceOrigin(), SourceTaintedOrigin::Untainted);

    JSFunction* requireFunction = JSC::JSBoundFunction::create(vm,
        globalObject,
        globalObject->requireFunctionUnbound(),
        moduleObject,
        ArgList(), 1, Bun::commonStrings(vm).requireString(), requireSourceCode);
    RETURN_IF_EXCEPTION(scope, nullptr);
    putModuleGraphRequireMain(vm, requireFunction, moduleObject);

    SourceCode resolveSourceCode = makeSource("resolve"_s, SourceOrigin(), SourceTaintedOrigin::Untainted);

    JSFunction* resolveFunction = JSC::JSBoundFunction::create(vm,
        globalObject,
        globalObject->requireResolveFunctionUnbound(),
        moduleObject,
        ArgList(), 1, Bun::commonStrings(vm).resolveString(), resolveSourceCode);
    RETURN_IF_EXCEPTION(scope, nullptr);

    requireFunction->putDirect(vm, JSC::Identifiers::resolveAtom(), resolveFunction, 0);

    return requireFunction;
}

} // namespace Bun
