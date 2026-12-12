#include "root.h"

#include "ModuleGraph.h"
#include "ZigGlobalObject.h"
#include "BunClientData.h"
#include "BunCompiledModules.h"
#include "BunProcess.h"
#include "ErrorCode.h"
#include "isBuiltinModule.h"
#include "JSCommonJSModule.h"
#include "JSDOMExceptionHandling.h"
#include "NodeAsyncHooks.h"
#include "NodeValidator.h"
#include "PathInlines.h"
#include "ExtendedDOMClientIsoSubspaces.h"
#include "ExtendedDOMIsoSubspaces.h"

#include <JavaScriptCore/CodeCache.h>
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/Exception.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/IdentifierInlines.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSLexicalEnvironmentInlines.h>
#include <JavaScriptCore/JSObjectInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/StackVisitor.h>
#include <JavaScriptCore/LazyClassStructureInlines.h>
#include <JavaScriptCore/JSModuleRecord.h>
#include <JavaScriptCore/ModuleProgramExecutable.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/PropertyNameArray.h>
#include <JavaScriptCore/SymbolTable.h>
#include <JavaScriptCore/ThreadAPI.h>
#include <wtf/Scope.h>
#include <JavaScriptCore/WeakGCMapInlines.h>
#include <wtf/text/StringBuilder.h>

namespace Bun {
using namespace JSC;

// ─── The overlay ─────────────────────────────────────────────────────────────────────
//
// A lexical environment over the global lexical environment: the module scope of the graph's
// loader, and the scope the wrappers of its CommonJS modules close over. It holds the host's
// `globals`, @moduleLoader (what import() compiles to a lookup of) and @moduleGraph (the
// graph, which is how code scoped to the overlay is attributed to it and keeps it alive).
// Graphs whose `globals` have the same names share one SymbolTable, which is what JSC keys
// shared module executables on.

static Identifier moduleGraphSlotName(VM& vm) { return WebCore::builtinNames(vm).moduleGraphPrivateName(); }
static Identifier moduleLoaderSlotName(VM& vm) { return vm.propertyNames->builtinNames().moduleLoaderPrivateName(); }

// The graph whose overlay `scope` is, or null.
static JSModuleGraph* moduleGraphOfOverlay(VM& vm, JSScope* scope)
{
    auto* environment = dynamicDowncast<JSLexicalEnvironment>(scope);
    if (!environment)
        return nullptr;
    auto entry = environment->symbolTable()->get(moduleGraphSlotName(vm).impl());
    return entry.isNull() ? nullptr : dynamicDowncast<JSModuleGraph>(environment->variableAt(entry.scopeOffset()).get());
}

JSModuleGraph* moduleGraphForFunction(JSObject* function)
{
    auto* jsFunction = dynamicDowncast<JSFunction>(function);
    if (!jsFunction || jsFunction->isHostFunction())
        return nullptr;
    VM& vm = jsFunction->vm();
    for (JSScope* scope = jsFunction->scope(); scope; scope = scope->next()) {
        if (auto* graph = moduleGraphOfOverlay(vm, scope))
            return graph;
    }
    return nullptr;
}

static ModuleGraphState& moduleGraphState(Zig::GlobalObject* globalObject)
{
    auto& state = globalObject->m_moduleGraphs;
    if (!state) {
        auto created = makeUnique<ModuleGraphState>(globalObject->vm().rootVM());
        publicationFence();
        state = WTF::move(created);
    }
    return *state;
}

static SymbolTable* overlaySymbolTable(Zig::GlobalObject* globalObject, const Vector<Identifier>& sortedNames, unsigned& shape)
{
    VM& vm = globalObject->vm();
    // One key per name set: each name as <length>:<name>, so no two sets share a key.
    StringBuilder keyBuilder;
    for (auto& name : sortedNames)
        keyBuilder.append(name.length(), ':', name.string());
    String key = keyBuilder.toString();
    ModuleLocker moduleLocker;
    auto& shapes = moduleGraphState(globalObject).overlayShapes;
    shape = shapes.ensure(key, [&] { return shapes.size() + 1; }).iterator->value;
    auto& symbolTables = moduleGraphState(globalObject).overlaySymbolTables;
    if (SymbolTable* existing = symbolTables.get(key))
        return existing;
    SymbolTable* symbolTable = SymbolTable::create(vm);
    auto add = [&](const Identifier& name) {
        symbolTable->add(NoLockingNecessary, name.impl(), SymbolTableEntry(VarOffset(symbolTable->takeNextScopeOffset(NoLockingNecessary))));
    };
    for (auto& name : sortedNames)
        add(name);
    add(moduleLoaderSlotName(vm));
    add(moduleGraphSlotName(vm));
    symbolTables.set(key, symbolTable);
    return symbolTable;
}

// The symbol table is shared by every overlay of its shape, each holding other values: a write
// invalidates the entry's watchpoint so compiled code never takes one overlay's value for a constant.
static void setOverlaySlot(VM& vm, JSLexicalEnvironment* overlay, const Identifier& name, JSValue value)
{
    SymbolTable* symbolTable = overlay->symbolTable();
    InlineWatchpointSet* watchpoints = nullptr;
    ScopeOffset offset;
    {
        ConcurrentJSLocker locker(symbolTable->m_lock);
        auto entry = symbolTable->find(locker, name.impl());
        ASSERT(entry != symbolTable->end(locker));
        offset = entry->value.scopeOffset();
        watchpoints = entry->value.watchpointSet();
    }
    overlay->variableAt(offset).set(vm, overlay, value);
    if (watchpoints)
        watchpoints->invalidate(vm, StringFireDetail("A Bun.ModuleGraph overlay variable was written"));
}

// The new graph's loader, over a new overlay holding `globals`.
__attribute__((minsize)) static JSModuleLoader* createModuleGraphLoader(Zig::GlobalObject* globalObject, JSObject* globals, unsigned& overlayShape)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Vector<Identifier> names;
    if (globals) {
        PropertyNameArrayBuilder properties(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
        globals->methodTable()->getOwnPropertyNames(globals, globalObject, properties, DontEnumPropertiesMode::Exclude);
        RETURN_IF_EXCEPTION(scope, nullptr);
        for (auto& name : properties)
            names.append(name);
        std::sort(names.begin(), names.end(), [](const Identifier& a, const Identifier& b) { return codePointCompare(a.string(), b.string()) < 0; });
    }
    SymbolTable* symbolTable = overlaySymbolTable(globalObject, names, overlayShape);
    JSLexicalEnvironment* overlay = JSLexicalEnvironment::create(vm, globalObject, globalObject->globalLexicalEnvironment(), symbolTable, jsUndefined());
    for (auto& name : names) {
        JSValue value = globals->get(globalObject, name);
        RETURN_IF_EXCEPTION(scope, nullptr);
        setOverlaySlot(vm, overlay, name, value);
    }
    JSModuleLoader* loader = JSModuleLoader::create(globalObject, vm, overlay);
    setOverlaySlot(vm, overlay, moduleLoaderSlotName(vm), loader);
    return loader;
}

// ─── Which graph ─────────────────────────────────────────────────────────────────────

JSModuleGraph* moduleGraphOfLoader(JSGlobalObject* globalObject, JSModuleLoader* loader)
{
    if (!loader || loader == globalObject->moduleLoader())
        return nullptr;
    return moduleGraphOfOverlay(globalObject->vm(), loader->moduleScope());
}

JSMap* requireMapOf(Zig::GlobalObject* globalObject, JSModuleGraph* graph)
{
    return graph ? graph->requireMap() : globalObject->requireMap();
}

void throwIfModuleGraphDisposed(JSGlobalObject* globalObject, ThrowScope& scope, JSModuleGraph* graph)
{
    if (graph && graph->disposed())
        throwException(globalObject, scope, createError(globalObject, ErrorCode::ERR_INVALID_STATE, "ModuleGraph has been disposed"_s));
}

JSModuleLoader* moduleLoaderOf(JSGlobalObject* globalObject, ThrowScope& scope, JSModuleGraph* graph)
{
    throwIfModuleGraphDisposed(globalObject, scope, graph);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return graph ? graph->loader() : globalObject->moduleLoader();
}

extern "C" bool Bun__hasStandaloneModuleGraph();

bool currentThreadLoadsOwnModules(VM& vm)
{
    if (!vm.isThreadVM() || !vm.groupMember()->thread)
        return false;
    static bool isEnabled;
    static std::once_flag once;
    std::call_once(once, [] {
        const char* flag = getenv("BUN_FEATURE_FLAG_THREAD_MODULES");
        isEnabled = flag && flag[0] == '1' && !hasCompiledModules() && !Bun__hasStandaloneModuleGraph();
    });
    return isEnabled;
}

static bool isCalledFromTopLevelOfModule(VM& vm, const String& path)
{
    bool isTopLevel = false;
    StackVisitor::visit(vm.topCallFrame, vm, [&](StackVisitor& visitor) {
        CodeBlock* code = visitor->codeBlock();
        if (!code || code->unlinkedCodeBlock()->isBuiltinFunction())
            return IterationStatus::Continue;
        isTopLevel = (code->codeType() == ModuleCode || code->source().view().startsWith("(exports, require, module, __filename, __dirname"_s))
            && code->ownerExecutable()->sourceURL() == path;
        return IterationStatus::Done;
    });
    return isTopLevel;
}

JSModuleGraph* threadModuleGraphForLoad(Zig::GlobalObject* globalObject, const String& path)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (path.contains("/node_modules/"_s) || path.contains("\\node_modules\\"_s) || isCalledFromTopLevelOfModule(vm, path))
        return nullptr;

    // The shared require map serves as the ThreadLocal.
    JSMap* key = globalObject->requireMap();
    JSWeakMap* locals = vm.groupMember()->thread->locals(vm);
    if (auto* graph = dynamicDowncast<JSModuleGraph>(locals->get(key)))
        return graph;
    JSModuleGraph* graph = callRemovable<Feature::ModuleGraph, RemovedFeatureStub::Abort, JSModuleGraph::createForThread>(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    locals->set(vm, key, graph);
    return graph;
}

Identifier moduleClaimKey(VM& vm, JSModuleGraph* graph, const Identifier& path)
{
    if (!graph || !graph->isOfThread() || path.isSymbol())
        return path;
    return Identifier::fromString(vm, makeString(reinterpret_cast<uintptr_t>(graph), ':', path.string()));
}

// The graph whose onError is given the errors of `graph`'s code: a graph that was given no onError
// is part of the program of the graph whose code made it. Null: the host's handlers.
static JSModuleGraph* graphGivenErrorsOf(JSModuleGraph* graph)
{
    while (graph && !graph->onError())
        graph = graph->maker();
    return graph;
}

// An error belongs to the graph whose context it happened in: the one that is current when the
// promise is rejected.
JSModuleGraph* moduleGraphRejecting(Zig::GlobalObject* globalObject)
{
    return graphGivenErrorsOf(currentModuleGraph(globalObject));
}

// ─── onError ─────────────────────────────────────────────────────────────────────────

static bool deliverToOnError(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSValue error, ASCIILiteral kind)
{
    graph = graphGivenErrorsOf(graph);
    if (!graph)
        return false;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSObject* onError = graph->onError();
    MarkedArgumentBuffer args;
    args.append(error);
    args.append(jsString(vm, String(kind)));
    // The handler is its maker's: it runs in the context the graph was made in (the host's, or the
    // enclosing graph's), so what it throws, rejects or starts is that context's.
    ErrorHandlerContextScope inMakersContext(globalObject, graph->maker());
    JSC::call(globalObject, onError, getCallData(onError), jsUndefined(), args);
    if (scope.exception()) [[unlikely]] {
        if (vm.hasPendingTerminationException())
            return true;
        auto* thrown = scope.exception();
        (void)scope.tryClearException();
        // What the handler lets escape is its own error, wherever inside it that was thrown: it goes on
        // to the handler's owner and does not come back here (an onError that re-enters its graph with
        // `run()` and throws there would otherwise be handed its own throw, without end).
        thrown->setAsyncContext(vm, globalObject->asyncContextData()->getInternalField(0));
        Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, thrown);
    }
    return true;
}

// VirtualMachine::unhandled_rejection, for a rejection native code reports as it happens (a
// `Bun.cron()` tick's, a module's that failed to load): whose it is, as the tracker would decide now.
extern "C" EncodedJSValue Bun__ModuleGraph__rejecting(JSGlobalObject* lexicalGlobalObject)
{
    JSModuleGraph* graph = moduleGraphRejecting(defaultGlobalObject(lexicalGlobalObject));
    return JSValue::encode(graph ? JSValue(graph) : jsNull());
}

// VirtualMachine::unhandled_rejection, first: `owner` is what moduleGraphRejecting decided
// when the promise was rejected. Returns whether a graph's onError took it.
extern "C" bool Bun__ModuleGraph__handleUnhandledRejection(JSGlobalObject* lexicalGlobalObject, EncodedJSValue reason, EncodedJSValue owner)
{
    auto* graph = dynamicDowncast<JSModuleGraph>(JSValue::decode(owner));
    return graph && deliverToOnError(defaultGlobalObject(lexicalGlobalObject), graph, JSValue::decode(reason), "unhandledRejection"_s);
}

static JSModuleGraph* moduleGraphOfFrame(Zig::GlobalObject*, JSValue asyncContext, JSObject** enteredWith);

// VirtualMachine::uncaught_exception, first. An exception is the graph's whose context it was thrown
// in (the engine notes it on the Exception: by the time it is reported, whoever entered that context
// to call the script has left it). A value nobody threw is reported as it happens: the current one.
extern "C" bool Bun__ModuleGraph__handleUncaughtException(JSGlobalObject* lexicalGlobalObject, EncodedJSValue encodedError)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (!globalObject->hasModuleGraphs())
        return false;
    JSValue error = JSValue::decode(encodedError);
    JSValue asyncContext;
    if (auto* exception = error.isCell() ? dynamicDowncast<JSC::Exception>(error.asCell()) : nullptr) {
        error = exception->value();
        asyncContext = exception->asyncContext();
    }
    if (!asyncContext)
        asyncContext = globalObject->asyncContextData()->getInternalField(0);
    return deliverToOnError(globalObject, moduleGraphOfFrame(globalObject, asyncContext, nullptr), error, "uncaughtException"_s);
}

// ─── The graph's context ─────────────────────────────────────────────────────────────
//
// A graph's context rides the async context (what AsyncLocalStorage uses): entering it pushes
// a frame shaped like async_hooks.ts's `Frame` whose `storage` is the graph — no
// AsyncLocalStorage ever matches it, so run()/exit()/enterWith() copy or share it like any
// other storage's frame and never drop it. The frames AsyncLocalStorage pushes on top are its
// own, unchanged: the current context is the first such frame from the head down.

// The graph whose context the frame chain headed by `asyncContext` is inside of, and the frame
// that entered it. A frame whose storage is the global object left the context the frames below
// are in, for the realm's own (createModuleGraphFrame). Only asked once a graph has been made.
static JSModuleGraph* moduleGraphOfFrame(Zig::GlobalObject* globalObject, JSValue asyncContext, JSObject** enteredWith = nullptr)
{
    VM& vm = globalObject->vm();
    auto& names = WebCore::builtinNames(vm);
    for (JSObject* frame = asyncContext.getObject(); frame;) {
        JSValue storage = frame->getDirect(vm, names.storagePublicName());
        if (!storage)
            return nullptr;
        if (auto* graph = dynamicDowncast<JSModuleGraph>(storage)) {
            if (enteredWith)
                *enteredWith = frame;
            return graph;
        }
        if (storage == globalObject)
            return nullptr;
        JSValue previous = frame->getDirect(vm, names.prevPublicName());
        frame = previous ? previous.getObject() : nullptr;
    }
    return nullptr;
}

// For built-ins that keep something long-lived of whoever made it (an http.Agent, a Bun.SQL, a
// PerformanceObserver), given the async context they are in: the Bun.ModuleGraph it is inside
// of, and the frame that entered that graph's context (what they `run()` their later work in,
// without keeping the AsyncLocalStorage stores of whoever made them).
JSC_DEFINE_HOST_FUNCTION(jsFunctionModuleGraphOfFrame, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* global = defaultGlobalObject(globalObject);
    if (!global->m_moduleGraphs)
        return JSValue::encode(jsUndefined());
    JSModuleGraph* graph = moduleGraphOfFrame(global, callFrame->argument(0));
    return JSValue::encode(graph ? JSValue(graph) : jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionModuleGraphFrameOfFrame, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* global = defaultGlobalObject(globalObject);
    if (!global->m_moduleGraphs)
        return JSValue::encode(jsUndefined());
    JSObject* enteredWith = nullptr;
    moduleGraphOfFrame(global, callFrame->argument(0), &enteredWith);
    return JSValue::encode(enteredWith ? JSValue(enteredWith) : jsUndefined());
}

// For built-ins that keep something of a graph's in a registry of the realm's (node:perf_hooks'
// observers): whether `frame`, the async context it was made in, is of a disposed graph.
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsFrameOfStoppedModuleGraph, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(jsBoolean(shouldDropCallbackOfStoppedModuleGraph(defaultGlobalObject(globalObject), callFrame->argument(0))));
}

JSModuleGraph* currentModuleGraph(Zig::GlobalObject* globalObject)
{
    if (!globalObject->hasModuleGraphs())
        return nullptr;
    return moduleGraphOfFrame(globalObject, globalObject->asyncContextData()->getInternalField(0));
}

JSObject* currentModuleGraphFrame(Zig::GlobalObject* globalObject)
{
    if (!globalObject->hasModuleGraphs())
        return nullptr;
    JSObject* enteredWith = nullptr;
    moduleGraphOfFrame(globalObject, globalObject->asyncContextData()->getInternalField(0), &enteredWith);
    return enteredWith;
}

// The frame's properties, in the order async_hooks.ts's Frame declares them, at fixed offsets.
enum ModuleGraphFrameOffset : PropertyOffset { FrameStorage,
    FrameValue,
    FramePrev,
    FrameMasked,
    NumberOfFrameProperties };

Structure* createModuleGraphFrameStructure(VM& vm, JSGlobalObject* globalObject)
{
    auto& names = WebCore::builtinNames(vm);
    Structure* structure = JSFinalObject::createStructure(vm, globalObject, jsNull(), NumberOfFrameProperties);
    const Identifier properties[] = { names.storagePublicName(), vm.propertyNames->value, names.prevPublicName(), names.maskedPublicName() };
    for (PropertyOffset expected = 0; expected < NumberOfFrameProperties; expected++) {
        PropertyOffset offset;
        structure = Structure::addPropertyTransition(vm, structure, properties[expected], 0, offset);
        RELEASE_ASSERT(offset == expected);
    }
    return structure;
}

JSObject* createAsyncContextFrame(Zig::GlobalObject* globalObject, JSObject* storage, JSValue previous)
{
    VM& vm = globalObject->vm();
    JSObject* frame = constructEmptyObject(vm, globalObject->moduleGraphFrameStructure());
    frame->putDirectOffset(vm, FrameStorage, storage);
    frame->putDirectOffset(vm, FrameValue, jsUndefined());
    frame->putDirectOffset(vm, FramePrev, previous);
    // What disable()d AsyncLocalStorages the frame below masks, frames above it mask too.
    JSValue masked = previous.isObject() ? asObject(previous)->getDirect(vm, WebCore::builtinNames(vm).maskedPublicName()) : JSValue();
    frame->putDirectOffset(vm, FrameMasked, masked ? masked : jsUndefined());
    return frame;
}

// `graph` null: a frame that leaves the graph's context the frames below are in, keeping their
// AsyncLocalStorage stores.
static JSObject* createModuleGraphFrame(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSValue previous)
{
    // No AsyncLocalStorage is ever this frame's storage: the graph, or the global object for the
    // realm's own context. (Not the frame: AsyncLocalStorage copies frames, and a copy is another object.)
    return createAsyncContextFrame(globalObject, graph ? static_cast<JSObject*>(graph) : static_cast<JSObject*>(globalObject), previous);
}

JSValue asyncContextWithoutModuleGraphs(Zig::GlobalObject* globalObject, JSValue asyncContext)
{
    if (!globalObject->hasModuleGraphs())
        return asyncContext;

    VM& vm = globalObject->vm();
    auto& names = WebCore::builtinNames(vm);
    auto isModuleGraphFrame = [&](JSObject* frame) {
        JSValue storage = frame->getDirect(vm, names.storagePublicName());
        return storage && (storage == globalObject || dynamicDowncast<JSModuleGraph>(storage));
    };

    // `asyncContext` keeps every frame alive. Frames older than the oldest graph frame are reused as-is. Newer ones are copied.
    Vector<JSObject*, 16> frames;
    size_t framesToRebuild = 0;
    for (JSObject* frame = asyncContext.getObject(); frame;) {
        frames.append(frame);
        if (isModuleGraphFrame(frame))
            framesToRebuild = frames.size();
        JSValue previous = frame->getDirect(vm, names.prevPublicName());
        frame = previous ? previous.getObject() : nullptr;
    }
    if (!framesToRebuild)
        return asyncContext;

    auto getField = [&](JSObject* frame, const Identifier& name) {
        JSValue value = frame->getDirect(vm, name);
        return value ? value : jsUndefined();
    };
    JSValue result = getField(frames[framesToRebuild - 1], names.prevPublicName());
    for (size_t i = framesToRebuild - 1; i--;) {
        JSObject* frame = frames[i];
        if (isModuleGraphFrame(frame))
            continue;
        JSObject* copy = constructEmptyObject(vm, globalObject->moduleGraphFrameStructure());
        copy->putDirectOffset(vm, FrameStorage, getField(frame, names.storagePublicName()));
        copy->putDirectOffset(vm, FrameValue, getField(frame, vm.propertyNames->value));
        copy->putDirectOffset(vm, FramePrev, result);
        copy->putDirectOffset(vm, FrameMasked, getField(frame, names.maskedPublicName()));
        result = copy;
    }
    return result;
}

// With no script on the stack, a microtask checkpoint resets the async context
// (GlobalObject::drainMicrotasks): inside a scope native code entered, to what it entered.
void noteEnteredFromEventLoop(Zig::GlobalObject* globalObject, JSValue asyncContext)
{
    VM& vm = globalObject->vm();
    if (vm.entryScope || !globalObject->m_moduleGraphs || vm.isThreadVM())
        return;
    auto& entered = globalObject->m_moduleGraphs->enteredFromEventLoop;
    if (asyncContext.isObject())
        entered.set(vm, asyncContext);
    else
        entered.clear();
}

JSValue moduleGraphAsyncContextAtEventLoop(Zig::GlobalObject* globalObject)
{
    auto* state = globalObject->m_moduleGraphs.get();
    return state && !globalObject->vm().isThreadVM() && state->enteredFromEventLoop ? state->enteredFromEventLoop.get() : jsUndefined();
}

// Makes `graph`'s context current; null: the realm's own, out of whatever graph's context is
// current (an event the graph's script dispatches to something of the host's). Returns the async context
// to restore, or the empty value when already there.
static JSValue makeContextCurrent(Zig::GlobalObject* globalObject, JSModuleGraph* graph)
{
    if (currentModuleGraph(globalObject) == graph)
        return {};
    auto* asyncContextData = globalObject->asyncContextData();
    JSValue previous = asyncContextData->getInternalField(0);
    // From the top of the event loop: the frame the graph's loader runs its modules in.
    JSValue frame = graph && previous.isUndefinedOrNull() ? graph->loader()->asyncContext() : JSValue();
    if (!frame || !frame.isObject())
        frame = createModuleGraphFrame(globalObject, graph, previous);
    asyncContextData->putInternalField(globalObject->vm(), 0, frame);
    return previous;
}

// VirtualMachine::entered_context: makes `context` the one native code entered (0: none) and
// returns the one to put back.
extern "C" uint32_t Bun__VirtualMachine__replaceEnteredContext(void* bunVM, uint32_t context);

ErrorHandlerContextScope::ErrorHandlerContextScope(Zig::GlobalObject* globalObject, JSModuleGraph* owner)
    : m_globalObject(globalObject)
    , m_previous(globalObject->asyncContextData()->getInternalField(0))
    , m_previousEntered(Bun__VirtualMachine__replaceEnteredContext(globalObject->bunVM(), (owner && !globalObject->vm().isThreadVM() ? owner->context() : *globalObject->scriptExecutionContext()).identifier()))
{
    makeContextCurrent(globalObject, owner);
}

ErrorHandlerContextScope::~ErrorHandlerContextScope()
{
    Bun__VirtualMachine__replaceEnteredContext(m_globalObject->bunVM(), m_previousEntered);
    m_globalObject->asyncContextData()->putInternalField(m_globalObject->vm(), 0, m_previous);
}

// As makeContextCurrent, for native code coming from the event loop: what it entered is what a
// microtask checkpoint with no script on the stack resets the async context to.
static JSValue enterContext(Zig::GlobalObject* globalObject, JSModuleGraph* graph)
{
    JSValue previous = makeContextCurrent(globalObject, graph);
    if (previous)
        noteEnteredFromEventLoop(globalObject, globalObject->asyncContextData()->getInternalField(0));
    return previous;
}

ModuleGraphContextScope::ModuleGraphContextScope(Zig::GlobalObject* globalObject, JSModuleGraph* graph)
{
    if (graph && !graph->isOfThread())
        m_previous = enterContext(globalObject, graph);
    if (m_previous)
        m_globalObject = globalObject;
}

ModuleGraphContextScope::ModuleGraphContextScope(Zig::GlobalObject* globalObject)
    : m_globalObject(globalObject)
    , m_previous(enterContext(globalObject, nullptr))
{
}

static void leaveModuleGraphContext(Zig::GlobalObject* globalObject, JSValue previous)
{
    globalObject->asyncContextData()->putInternalField(globalObject->vm(), 0, previous);
    noteEnteredFromEventLoop(globalObject, previous);
}

ModuleGraphContextScope::~ModuleGraphContextScope()
{
    if (m_previous)
        leaveModuleGraphContext(m_globalObject, m_previous);
}

// VirtualMachine::leave_entered_contexts. Returns the async context to restore. Empty: nothing to do.
extern "C" EncodedJSValue Bun__ModuleGraph__leaveEnteredContexts(JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    ASSERT(!globalObject->vm().entryScope);
    JSValue entered = moduleGraphAsyncContextAtEventLoop(globalObject);
    if (entered.isUndefined())
        return JSValue::encode(JSValue());
    leaveModuleGraphContext(globalObject, jsUndefined());
    return JSValue::encode(entered);
}

bool shouldDropCallbackOfStoppedModuleGraph(Zig::GlobalObject* globalObject, JSValue asyncContext)
{
    auto* state = globalObject->m_moduleGraphs.get();
    if (!state)
        return false;
    JSModuleGraph* graph = moduleGraphOfFrame(globalObject, asyncContext);
    return graph && graph->context().isStopped();
}

// ─── JSModuleGraph ───────────────────────────────────────────────────────────────────

const ClassInfo JSModuleGraph::s_info = { "ModuleGraph"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSModuleGraph) };

template<typename, SubspaceAccess mode>
GCClient::IsoSubspace* JSModuleGraph::subspaceFor(VM& vm)
{
    if constexpr (mode == SubspaceAccess::Concurrently)
        return nullptr;
    return WebCore::subspaceForImpl<JSModuleGraph, WebCore::UseCustomHeapCellType::Yes>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForJSModuleGraph, m_subspaceForJSModuleGraph));
}

Structure* JSModuleGraph::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return createClassStructure(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

JSModuleGraph::JSModuleGraph(VM& vm, Structure* structure, RefPtr<WebCore::ScriptExecutionContext>&& context, JSModuleLoader* loader, unsigned overlayShape, JSObject* onError, JSModuleGraph* maker)
    : Base(vm, structure)
    , m_context(WTF::move(context))
    , m_loader(loader, WriteBarrierEarlyInit)
    , m_onError(onError, WriteBarrierEarlyInit)
    , m_maker(maker, WriteBarrierEarlyInit)
    , m_overlayShape(overlayShape)
{
}

JSModuleGraph* JSModuleGraph::create(VM& vm, Zig::GlobalObject* globalObject, Structure* structure, JSModuleLoader* loader, unsigned overlayShape, JSObject* onError, JSModuleGraph* maker)
{
    Ref context = globalObject->scriptExecutionContext()->createForModuleGraph();
    // Made in a graph's context it is that graph's, like everything else opened there: disposed
    // with it, and its maker for errors.
    if (maker)
        maker->context().ownGraphContext(globalObject, context.get());
    auto* cell = new (NotNull, allocateCell<JSModuleGraph>(vm)) JSModuleGraph(vm, structure, WTF::move(context), loader, overlayShape, onError, maker);
    cell->finishCreation(vm, globalObject);
    return cell;
}

JSModuleGraph* JSModuleGraph::createForThread(Zig::GlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    unsigned overlayShape = 0;
    JSModuleLoader* loader = createModuleGraphLoader(globalObject, nullptr, overlayShape);
    RETURN_IF_EXCEPTION(scope, nullptr);
    Structure* structure = globalObject->JSModuleGraphStructure();
    auto* cell = new (NotNull, allocateCell<JSModuleGraph>(vm)) JSModuleGraph(vm, structure, nullptr, loader, overlayShape, nullptr, nullptr);
    cell->finishCreation(vm, globalObject);
    return cell;
}

void JSModuleGraph::destroy(JSCell* cell)
{
    auto* graph = static_cast<JSModuleGraph*>(cell);
    if (graph->m_context)
        graph->m_context->moduleGraphDestroyed();
    graph->JSModuleGraph::~JSModuleGraph();
}

void JSModuleGraph::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    m_requireMap.set(vm, this, JSMap::create(vm, globalObject->mapStructure()));
    setOverlaySlot(vm, overlay(), moduleGraphSlotName(vm), this);
    if (isOfThread())
        return;
    m_context->setModuleGraph(globalObject, this);
    // The graph's context travels with the async context: the top-level code of the graph's
    // modules runs in it however their evaluation is reached, and run() enters it.
    auto* zigGlobal = defaultGlobalObject(globalObject);
    zigGlobal->setAsyncContextTrackingEnabled(true);
    m_loader->setAsyncContext(vm, createModuleGraphFrame(zigGlobal, this, jsUndefined()));
}

JSLexicalEnvironment* JSModuleGraph::overlay() const
{
    return uncheckedDowncast<JSLexicalEnvironment>(m_loader->moduleScope());
}

template<typename Visitor>
void JSModuleGraph::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSModuleGraph>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_loader);
    visitor.append(thisObject->m_requireMap);
    visitor.append(thisObject->m_requireCache);
    visitor.append(thisObject->m_onError);
    visitor.append(thisObject->m_maker);
    visitor.append(thisObject->m_mainPath);
    Locker locker { thisObject->cellLock() };
    for (auto* wrapper : thisObject->m_commonJSWrappers)
        visitor.appendUnbarriered(wrapper);
    for (auto& [executable, key] : thisObject->m_moduleExecutables)
        visitor.appendUnbarriered(executable);
}
DEFINE_VISIT_CHILDREN(JSModuleGraph);

void JSModuleGraph::keepCommonJSWrapper(VM& vm, CodeBlock* wrapper)
{
    {
        Locker locker { cellLock() };
        if (!m_commonJSWrappers.add(wrapper).isNewEntry)
            return;
    }
    vm.writeBarrier(this, wrapper);
}

void JSModuleGraph::keepModuleExecutable(VM& vm, ModuleProgramExecutable* executable, UniquedStringImpl* key)
{
    {
        Locker locker { cellLock() };
        m_moduleExecutables.append({ executable, key });
    }
    vm.writeBarrier(this, executable);
}

// Like dynamic import(), every failure past the receiver check is a rejection of the
// returned promise (the caller turns a throw into one), never a synchronous throw.
__attribute__((minsize)) JSPromise* JSModuleGraph::import(Zig::GlobalObject* globalObject, JSValue specifierValue, bool mayBecomeMain)
{
    ModuleLocker moduleLocker;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    // Called by what a disposed graph had queued (on a graph it made, or still holds): like
    // everything such code starts, it does not start. The host is told the graph is disposed.
    if (auto* current = globalObject->currentScriptExecutionContext(); current->isForModuleGraph() && current->isStopped())
        return JSPromise::create(vm, globalObject->promiseStructure());
    JSModuleLoader* loader = moduleLoaderOf(globalObject, scope, this);
    RETURN_IF_EXCEPTION(scope, nullptr);
    V::validateString(scope, globalObject, specifierValue, "specifier"_s);
    RETURN_IF_EXCEPTION(scope, nullptr);
    String specifier = specifierValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    // Bare/relative specifiers resolve against process.cwd().
    JSValue cwdValue = getCachedCwd(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    String cwd = cwdValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    auto referrer = Identifier::fromString(vm, makeString(cwd, PLATFORM_SEP, "[module-graph]"_s));
    Identifier key = loader->resolve(globalObject, Identifier::fromString(vm, specifier), referrer, nullptr, /* useImportMap */ true);
    RETURN_IF_EXCEPTION(scope, nullptr);
    // The first import makes its module main, whether or not it then loads. (Not a builtin: it
    // is no graph's module.)
    bool becomesMain = mayBecomeMain && !m_mainPath && !Bun::isBuiltinModule(key.string());
    if (becomesMain)
        m_mainPath.set(vm, this, jsString(vm, key.string()));
    if (vm.isThreadVM()) [[unlikely]] {
        JSPromise* imported = loader->requestImportModuleForKey(globalObject, key, referrer, nullptr, nullptr, /* deferred */ false, /* referrerAsyncOrder */ -1);
        RETURN_IF_EXCEPTION(scope, nullptr);
        // The loader's promise counts as handled.
        JSPromise* result = JSPromise::create(vm, globalObject->promiseStructure());
        result->pipeFrom(vm, imported);
        return result;
    }
    // JSModuleLoader::requestImportModule() after its resolve, which would ask about the key.
    JSPromise* loaded = loader->loadModule(globalObject, key, nullptr, nullptr, { ModuleLoadFlag::Evaluate, ModuleLoadFlag::Dynamic });
    if (scope.exception()) [[unlikely]] {
        if (becomesMain)
            m_mainPath.clear();
        return nullptr;
    }
    JSPromise* result = JSPromise::create(vm, globalObject->promiseStructure());
    loaded->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ImportModuleNamespace, result, jsUndefined());
    return result;
}

// Drops the loader's registry and the graph's CommonJS cache, and stops the graph's context.
// No promise is settled. Code of the graph that is still running keeps what it closes over, as
// usual; onError stays for its errors.
void JSModuleGraph::dispose(Zig::GlobalObject* globalObject)
{
    clearRegistry();
    // Everything the graph's script opened goes: servers, sockets, timers, in-flight requests,
    // child processes, workers.
    m_context->stop(globalObject);
    clearRequireCache(globalObject);
}

void JSModuleGraph::clearRegistry()
{
    if (!disposed())
        m_loader->clearAll();
}

void JSModuleGraph::clearRequireCache(Zig::GlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    m_requireMap->clear(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    m_requireCache.clear();
}

// ─── bun test --isolate=modules ───────────────────────────────────────────────

JSModuleGraph* testFileModuleGraph(Zig::GlobalObject* globalObject)
{
    ModuleLocker moduleLocker;
    return globalObject->hasModuleGraphs() ? globalObject->m_moduleGraphs->testFile.get() : nullptr;
}

JSModuleLoader* testFileModuleLoader(Zig::GlobalObject* globalObject)
{
    auto* graph = testFileModuleGraph(globalObject);
    return graph ? graph->loader() : globalObject->moduleLoader();
}

JSMap* testFileRequireMap(Zig::GlobalObject* globalObject)
{
    return requireMapOf(globalObject, testFileModuleGraph(globalObject));
}

// Returns the ID of the context to run the file's callbacks in.
extern "C" uint32_t Bun__TestFile__enterModuleGraph(Zig::GlobalObject* globalObject)
{
    ModuleLocker moduleLocker;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    unsigned overlayShape = 0;
    JSModuleLoader* loader = createModuleGraphLoader(globalObject, nullptr, overlayShape);
    scope.assertNoException();
    auto* graph = JSModuleGraph::create(vm, globalObject, globalObject->JSModuleGraphStructure(), loader, overlayShape, nullptr, nullptr);
    moduleGraphState(globalObject).testFile.set(vm, graph);
    // node:module is shared by all files, and `Module._cache` is the running file's require.cache.
    if (globalObject->m_nodeModuleConstructor.isInitialized()) {
        JSValue cache = requireCacheOf(globalObject, graph, nullptr);
        scope.assertNoException();
        globalObject->m_nodeModuleConstructor.get(globalObject)->putDirect(vm, Identifier::fromString(vm, "_cache"_s), cache);
    }
    return graph->context().identifier();
}

extern "C" __attribute__((minsize)) void Bun__TestFile__leaveModuleGraph(Zig::GlobalObject* globalObject)
{
    ModuleLocker moduleLocker;
    EngineLocker codeLocker { EngineLock::Code };
    VM& vm = globalObject->vm();
    auto& state = moduleGraphState(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSModuleGraph* finished = state.testFile.get();
    if (!finished)
        return;

    {
        DeferGC deferGC(vm);
        // Same key as JSModuleRecord::getOrMakeExecutable().
        SymbolTable* moduleScope = finished->overlay()->symbolTable();
        for (auto& entry : finished->loader()->moduleMap().values()) {
            UniquedStringImpl* key = entry->key().impl();
            ModuleProgramExecutable* executable = globalObject->moduleProgramExecutables().get({ key, moduleScope });
            if (!executable)
                continue;
            finished->keepModuleExecutable(vm, executable, key);
            // Later files compare their imports against these before reusing the executable. JSC normally asks the
            // record that linked it, but that record will be gone by then.
            if (JSModuleRecord* linker = executable->linkerImportedBindings() ? nullptr : executable->linker()) {
                executable->setLinkerImportedBindings(linker->importedBindings(globalObject));
                (void)scope.tryClearException();
            }
        }
    }
    constexpr size_t maxFinishedTestFiles = 8;
    if (state.finishedTestFiles.size() == maxFinishedTestFiles)
        state.finishedTestFiles.removeFirst();
    state.finishedTestFiles.append(Strong<JSModuleGraph>(vm, finished));

    // Same as Zig__GlobalObject__createForTestIsolation().
    size_t loadedModules = finished->loader()->moduleMap().size() + finished->requireMap()->size();
    if (size_t entries = std::min<size_t>(2 * loadedModules, 16384); entries > vm.codeCache()->workingSetMaxEntries())
        vm.codeCache()->setWorkingSetMaxEntries(entries);

    state.testFile.clear();
    finished->dispose(globalObject);
    (void)scope.tryClearException();
    // Preloads run again for the next file and re-register their plugins and mocks.
    globalObject->onLoadPlugins.clear();
    globalObject->onResolvePlugins.clear();
    // The runner restores the working directory.
    globalObject->processObject()->clearCachedCwd();
}

// ─── Bun.ModuleGraph ──────────────────────────────────────────────────────────

static JSC_DECLARE_HOST_FUNCTION(jsModuleGraphPrototypeFunction_import);
static JSC_DECLARE_HOST_FUNCTION(jsModuleGraphPrototypeFunction_dispose);
static JSC_DECLARE_HOST_FUNCTION(jsModuleGraphPrototypeFunction_run);
static JSC_DECLARE_CUSTOM_GETTER(jsModuleGraphConstructorGetter_current);

static JSModuleGraph* thisModuleGraph(JSGlobalObject* globalObject, ThrowScope& scope, JSValue thisValue, ASCIILiteral method)
{
    auto* graph = dynamicDowncast<JSModuleGraph>(thisValue);
    if (!graph) [[unlikely]]
        WebCore::throwThisTypeError(*globalObject, scope, "ModuleGraph"_s, method);
    return graph;
}

JSC_DEFINE_HOST_FUNCTION(jsModuleGraphPrototypeFunction_import, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSModuleGraph* graph = thisModuleGraph(globalObject, scope, callFrame->thisValue(), "import"_s);
    RETURN_IF_EXCEPTION(scope, {});
    JSPromise* result = graph->import(globalObject, callFrame->argument(0));
    if (scope.exception()) [[unlikely]]
        return JSValue::encode(JSPromise::rejectedPromiseWithCaughtException(globalObject, scope));
    return JSValue::encode(result);
}

// run(fn, ...args): call `fn` inside the graph's context, so what it and everything it starts
// open belongs to the graph — for calling into the graph's code from outside it.
JSC_DEFINE_HOST_FUNCTION(jsModuleGraphPrototypeFunction_run, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSModuleGraph* graph = thisModuleGraph(globalObject, scope, callFrame->thisValue(), "run"_s);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue function = callFrame->argument(0);
    V::validateFunction(scope, globalObject, function, "fn"_s);
    RETURN_IF_EXCEPTION(scope, {});
    // Inside a disposed graph whatever `fn` starts would silently never complete: say so, as import() does.
    throwIfModuleGraphDisposed(globalObject, scope, graph);
    RETURN_IF_EXCEPTION(scope, {});
    ModuleGraphContextScope context(globalObject, graph);
    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::call(globalObject, function, getCallData(function), jsUndefined(), ArgList(callFrame, 1))));
}

JSC_DEFINE_HOST_FUNCTION(jsModuleGraphPrototypeFunction_dispose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSModuleGraph* graph = thisModuleGraph(globalObject, scope, callFrame->thisValue(), "dispose"_s);
    RETURN_IF_EXCEPTION(scope, {});
    if (globalObject->vm().isThreadVM()) [[unlikely]]
        return JSValue::encode(throwConcurrentAccessError(globalObject, scope, "Only the main thread can dispose a ModuleGraph"_s));
    graph->dispose(defaultGlobalObject(globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

// ModuleGraph.current: the graph whose context the calling code is running in (what it opens now
// would be that graph's), or undefined in the host's. For host functions shared by several graphs.
JSC_DEFINE_CUSTOM_GETTER(jsModuleGraphConstructorGetter_current, (JSGlobalObject * globalObject, EncodedJSValue, PropertyName))
{
    JSModuleGraph* graph = currentModuleGraph(defaultGlobalObject(globalObject));
    return JSValue::encode(graph ? JSValue(graph) : jsUndefined());
}

class JSModuleGraphPrototype final : public JSNonFinalObject {
public:
    using Base = JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags;
    static JSModuleGraphPrototype* create(VM& vm, JSGlobalObject* globalObject, Structure* structure)
    {
        auto* prototype = new (NotNull, allocatePlainObjectCell(vm, sizeof(JSModuleGraphPrototype))) JSModuleGraphPrototype(vm, structure);
        prototype->finishCreation(vm, globalObject);
        return prototype;
    }
    DECLARE_INFO;
    template<typename CellType, SubspaceAccess>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSModuleGraphPrototype, Base);
        return &vm.plainObjectSpace();
    }
    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        auto* structure = createClassStructure(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
        structure->setMayBePrototype(true);
        return structure;
    }

private:
    JSModuleGraphPrototype(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
    }
    void finishCreation(VM&, JSGlobalObject*);
};

static const HashTableValue JSModuleGraphPrototypeTableValues[] = {
    { "import"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsModuleGraphPrototypeFunction_import, 1 } },
    { "dispose"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsModuleGraphPrototypeFunction_dispose, 0 } },
    { "run"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsModuleGraphPrototypeFunction_run, 1 } },
};

const ClassInfo JSModuleGraphPrototype::s_info = { "ModuleGraph"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSModuleGraphPrototype) };

void JSModuleGraphPrototype::finishCreation(VM& vm, JSGlobalObject*)
{
    Base::finishCreation(vm);
    reifyStaticPropertyTable(vm, JSModuleGraph::info(), JSModuleGraphPrototypeTableValues, *this);
    putDirectWithoutTransition(vm, vm.propertyNames->disposeSymbol, getDirect(vm, Identifier::fromString(vm, "dispose"_s)), static_cast<unsigned>(PropertyAttribute::DontEnum));
    putToStringTagWithoutTransition(vm, this, info());
}

class JSModuleGraphConstructor final : public InternalFunction {
public:
    using Base = InternalFunction;
    static constexpr unsigned StructureFlags = Base::StructureFlags;
    static constexpr DestructionMode needsDestruction = DoesNotNeedDestruction;
    static JSModuleGraphConstructor* create(VM& vm, JSGlobalObject* globalObject, Structure* structure, JSObject* prototype)
    {
        auto* constructor = new (NotNull, allocateCell<JSModuleGraphConstructor>(vm)) JSModuleGraphConstructor(vm, structure);
        constructor->finishCreation(vm, globalObject, prototype);
        return constructor;
    }
    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        return createClassStructure(vm, globalObject, prototype, TypeInfo(InternalFunctionType, StructureFlags), info());
    }
    DECLARE_INFO;
    static JSC_HOST_CALL_ATTRIBUTES EncodedJSValue construct(JSGlobalObject*, CallFrame*);
    static JSC_HOST_CALL_ATTRIBUTES EncodedJSValue call(JSGlobalObject* globalObject, CallFrame*)
    {
        auto& vm = JSC::getVM(globalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        return throwVMTypeError(globalObject, scope, "Class constructor ModuleGraph cannot be invoked without 'new'"_s);
    }

private:
    JSModuleGraphConstructor(VM& vm, Structure* structure)
        : Base(vm, structure, call, construct)
    {
    }
    void finishCreation(VM& vm, JSGlobalObject*, JSObject* prototype)
    {
        Base::finishCreation(vm, 1, "ModuleGraph"_s, PropertyAdditionMode::WithoutStructureTransition);
        putDirectWithoutTransition(vm, vm.propertyNames->prototype, prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
        putDirectCustomAccessor(vm, Identifier::fromString(vm, "current"_s), CustomGetterSetter::create(vm, jsModuleGraphConstructorGetter_current, nullptr), PropertyAttribute::CustomAccessor | PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum);
    }
};

const ClassInfo JSModuleGraphConstructor::s_info = { "ModuleGraph"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSModuleGraphConstructor) };

// new Bun.ModuleGraph({ globals?, onError? })
JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSModuleGraphConstructor::construct(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame)
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(ModuleGraph, JSModuleGraphConstructor::construct);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (globalObject->vm().isThreadVM()) [[unlikely]]
        return JSValue::encode(throwConcurrentAccessError(globalObject, scope, "Only the main thread can create a ModuleGraph"_s));
    JSObject* globals = nullptr;
    JSObject* onError = nullptr;
    JSValue optionsValue = callFrame->argument(0);
    if (!optionsValue.isUndefined()) {
        V::validateObject(scope, globalObject, optionsValue, "options"_s);
        RETURN_IF_EXCEPTION(scope, {});
        JSObject* options = optionsValue.getObject();
        JSValue globalsValue = options->get(globalObject, Identifier::fromString(vm, "globals"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!globalsValue.isUndefined()) {
            V::validateObject(scope, globalObject, globalsValue, "options.globals"_s);
            RETURN_IF_EXCEPTION(scope, {});
            globals = globalsValue.getObject();
        }
        JSValue onErrorValue = options->get(globalObject, Identifier::fromString(vm, "onError"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!onErrorValue.isUndefined()) {
            V::validateFunction(scope, globalObject, onErrorValue, "options.onError"_s);
            RETURN_IF_EXCEPTION(scope, {});
            onError = asObject(onErrorValue);
        }
    }

    Structure* structure = globalObject->JSModuleGraphStructure();
    JSObject* newTarget = asObject(callFrame->newTarget());
    if (newTarget != callFrame->jsCallee()) {
        structure = InternalFunction::createSubclassStructure(globalObject, newTarget, structure);
        RETURN_IF_EXCEPTION(scope, {});
    }
    unsigned overlayShape = 0;
    JSModuleLoader* loader = createModuleGraphLoader(globalObject, globals, overlayShape);
    RETURN_IF_EXCEPTION(scope, {});
    beginTrackingAsyncContexts(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(JSModuleGraph::create(vm, globalObject, structure, loader, overlayShape, onError, currentModuleGraph(globalObject)));
}

void initJSModuleGraphClassStructure(LazyClassStructure::Initializer& init)
{
    auto* prototype = JSModuleGraphPrototype::create(init.vm, init.global, JSModuleGraphPrototype::createStructure(init.vm, init.global, init.global->objectPrototype()));
    auto* structure = JSModuleGraph::createStructure(init.vm, init.global, prototype);
    auto* constructor = JSModuleGraphConstructor::create(init.vm, init.global, JSModuleGraphConstructor::createStructure(init.vm, init.global, init.global->functionPrototype()), prototype);
    init.setPrototype(prototype);
    init.setStructure(structure);
    init.setConstructor(constructor);
}

} // namespace Bun

extern "C" void Bun__closeSQLiteDatabasesOfGraphContext(WebCore::ScriptExecutionContextIdentifier);
extern "C" void Bun__closeNodeSqliteDatabasesOfGraphContext(WebCore::ScriptExecutionContextIdentifier);

namespace WebCore {

using namespace JSC;

ScriptExecutionContext& ScriptExecutionContext::ofRealm(JSGlobalObject* globalObject)
{
    return *defaultGlobalObject(globalObject)->scriptExecutionContext();
}

ScriptExecutionContext& ScriptExecutionContext::current(JSGlobalObject* globalObject)
{
    return *defaultGlobalObject(globalObject)->currentScriptExecutionContext();
}

bool ScriptExecutionContext::isRealmRetired(JSGlobalObject* globalObject)
{
    return Bun::isRetiredTestIsolationRealm(globalObject);
}

JSValue ScriptExecutionContext::enterModuleGraph(JSGlobalObject* globalObject, JSValue graph)
{
    return Bun::enterContext(defaultGlobalObject(globalObject), graph ? downcast<Bun::JSModuleGraph>(graph) : nullptr);
}

void ScriptExecutionContext::leaveModuleGraph(JSGlobalObject* globalObject, JSValue previous)
{
    Bun::leaveModuleGraphContext(defaultGlobalObject(globalObject), previous);
}

void ScriptExecutionContext::clearRegistryOfModuleGraph(JSGlobalObject*, JSValue graph)
{
    downcast<Bun::JSModuleGraph>(graph)->clearRegistry();
}

void ScriptExecutionContext::clearRequireCacheOfModuleGraph(JSGlobalObject*, JSValue value)
{
    auto* graph = downcast<Bun::JSModuleGraph>(value);
    auto* globalObject = defaultGlobalObject(graph->globalObject());
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    graph->clearRequireCache(globalObject);
    // (Emptying its require map can run a getter; the graph being disposed has nobody to tell.)
    (void)scope.tryClearException();
}

void ScriptExecutionContext::closeDatabasesOfModuleGraph(uint32_t identifier)
{
    callRemovable<Bun::Feature::Sqlite, RemovedFeatureStub::ReturnDefault, Bun__closeSQLiteDatabasesOfGraphContext>(identifier);
    callRemovable<Bun::Feature::Sqlite, RemovedFeatureStub::ReturnDefault, Bun__closeNodeSqliteDatabasesOfGraphContext>(identifier);
}

}
