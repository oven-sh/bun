#include "root.h"

#include "ThreadModules.h"
#include "BunCompiledModules.h"
#include "JSCommonJSModule.h"
#include "ModuleGraph.h"
#include "PathInlines.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/CyclicModuleRecord.h>
#include <JavaScriptCore/JSThread.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/ModuleThreads.h>
#include <JavaScriptCore/StackVisitor.h>

extern "C" bool Bun__hasStandaloneModuleGraph();
extern "C" bool Bun__VM__isFolderOfNamedPackage(void* bunVM, const BunString* folder);
extern "C" BunString Bun__VM__findTopLevelLoads(void* bunVM, const BunString* file, bool areImportsKnown);
extern "C" JSC::EncodedJSValue SYSV_ABI BunObject_getter_main(JSC::JSGlobalObject*);

namespace Bun {
using namespace JSC;

static constexpr auto keyOfEntryPointWrapper = "bun:main"_s;
#if OS(WINDOWS)
static constexpr auto folderOfInstalledPackages = "\\node_modules\\"_s;
#else
static constexpr auto folderOfInstalledPackages = "/node_modules/"_s;
#endif

void willLoadEntryPointWithThreads(Zig::GlobalObject* globalObject, const String& key, IsPreload isPreload)
{
    if (hasCompiledModules() || Bun__hasStandaloneModuleGraph() || globalObject->vm().isThreadVM() || key.startsWith("macro:"_s))
        return;
    String entryPoint = key;
    if (isPreload == IsPreload::Yes || key == keyOfEntryPointWrapper) {
        JSValue main = JSValue::decode(BunObject_getter_main(globalObject));
        entryPoint = main && main.isString() ? asString(main)->tryGetValue().data : emptyString();
    }
    auto& state = globalObject->m_threadModules;
    if (!state) {
        auto created = makeUnique<ThreadModulesState>();
        publicationFence();
        state = WTF::move(created);
    }
    ModuleLocker moduleLocker;
    state->entryPoint = WTF::move(entryPoint);
    if (isPreload == IsPreload::Yes)
        state->preloads.appendIfNotContains(key);
    state->files = nullptr;
    state->version++;
}

static StringView pathOfModuleKey(StringView key)
{
    // A Windows path can begin with \\?\.
    return key.left(key.find('?', key.startsWith("\\\\?\\"_s) ? 4 : 0));
}

static bool hasExtensionOfCode(StringView path)
{
    for (auto extension : { ".js"_s, ".mjs"_s, ".cjs"_s, ".jsx"_s, ".ts"_s, ".mts"_s, ".cts"_s, ".tsx"_s }) {
        if (path.endsWith(extension))
            return true;
    }
    return false;
}

static String packageRootOfFolder(Zig::GlobalObject* globalObject, StringView folder)
{
    auto& state = *globalObject->m_threadModules;
    {
        Locker locker { state.lock };
        if (auto found = state.packageRootOfFolder.find<StringViewHashTranslator>(folder); found != state.packageRootOfFolder.end())
            return found->value;
    }
    String root = emptyString();
    SuspendLocksScope suspendLocks;
    for (StringView above = folder; !above.isEmpty();) {
        String path = above.toString();
        BunString pathForResolver = Bun::toString(path);
        if (Bun__VM__isFolderOfNamedPackage(globalObject->bunVM(), &pathForResolver)) {
            root = WTF::move(path);
            break;
        }
        above = above.left(above.length() - 1);
        above = above.left(above.reverseFind(PLATFORM_SEP) + 1);
    }
    Locker locker { state.lock };
    return state.packageRootOfFolder.add(folder.toString(), WTF::move(root)).iterator->value;
}

// Empty for a file of no package.
static String packageRootOfFile(Zig::GlobalObject* globalObject, StringView key)
{
    StringView path = pathOfModuleKey(key);
    size_t start = path.reverseFind(folderOfInstalledPackages);
    if (start == notFound)
        return packageRootOfFolder(globalObject, path.left(path.reverseFind(PLATFORM_SEP) + 1));
    start += folderOfInstalledPackages.length();
    size_t end = path.find(PLATFORM_SEP, start);
    if (end != notFound && path[start] == '@')
        end = path.find(PLATFORM_SEP, end + 1);
    return path.left(end).toString();
}

static bool isFileOfApp(Zig::GlobalObject* globalObject, const FilesOfApp& files, const String& key)
{
    return !key.isEmpty() && isAbsolutePath(key) && packageRootOfFile(globalObject, key) == files.packageRoot;
}

static AbstractModuleRecord* findSharedRecord(Zig::GlobalObject* globalObject, const String& key)
{
    ModuleLocker moduleLocker;
    auto* entry = globalObject->moduleLoader()->registryEntry(Identifier::fromString(globalObject->vm(), key));
    return entry ? entry->recordOfAnyThread() : nullptr;
}

static Ref<FilesOfApp> currentFilesOfApp(Zig::GlobalObject* globalObject)
{
    auto& state = *globalObject->m_threadModules;
    ModuleLocker moduleLocker;
    if (state.files)
        return *state.files;

    // Looking for a package root lets go of the lock.
    unsigned version = state.version;
    String entryPoint = state.entryPoint;
    Ref files = adoptRef(*new FilesOfApp);
    files->roots = state.preloads;
    if (!entryPoint.isEmpty())
        files->roots.append(entryPoint);
    files->packageRoot = isAbsolutePath(entryPoint) ? packageRootOfFile(globalObject, entryPoint) : emptyString();
    if (version != state.version)
        return files;
    if (!state.files)
        state.files = WTF::move(files);
    return *state.files;
}

// As in a compiled program, this goes by the text of the files, and not by which of their loads have run.
static void findSharedFiles(Zig::GlobalObject* globalObject, FilesOfApp& files)
{
    VM& vm = globalObject->vm();
    ModuleLocker moduleLocker;
    HashSet<String> shared;
    shared.addAll(files.roots);
    Vector<String> unread = files.roots;
    unread.append(keyOfEntryPointWrapper);
    while (!unread.isEmpty() && !files.hasShared.load()) {
        String key = unread.takeLast();
        Vector<String> loaded;
        // Only a record has what plugins have made of the file and of its imports.
        auto* record = dynamicDowncast<CyclicModuleRecord>(findSharedRecord(globalObject, key));
        bool areImportsKnown = record;
        for (size_t i = 0; record && i < record->requestedModules().size(); ++i) {
            auto& request = record->requestedModules()[i];
            // `with { type: "text" }` does not load the file as a module.
            if (request.type() != ScriptFetchParameters::Type::JavaScript && request.type() != ScriptFetchParameters::Type::JSON)
                continue;
            auto* imported = record->hostResolveImportedModule(globalObject, request.m_specifier, request.type());
            loaded.append(imported ? imported->moduleKey().impl() : record->resolvedRequests().get({ request.m_specifier.impl(), request.type() }));
            areImportsKnown &= !!imported;
        }
        letOtherThreadsUseModules(vm);

        SuspendLocksScope suspendLocks;
        String path = pathOfModuleKey(key).toString();
        if (isAbsolutePath(path) && (hasExtensionOfCode(path) || files.roots.contains(key))) {
            BunString file = Bun::toString(path);
            loaded.appendVector(Bun__VM__findTopLevelLoads(globalObject->bunVM(), &file, areImportsKnown).transferToWTFString().split('\0'));
        }
        for (auto& each : loaded) {
            if (isFileOfApp(globalObject, files, each) && shared.add(each).isNewEntry)
                unread.append(each);
        }
    }
    if (files.hasShared.load())
        return;
    files.shared = WTF::move(shared);
    files.hasShared.store(true);
}

static bool isKindOfFileThatIsCopied(const String& key, const String& typeAttribute)
{
    if (key.isEmpty() || !isAbsolutePath(key))
        return false;
    StringView path = pathOfModuleKey(key);
    if (path.endsWith(".json"_s))
        return typeAttribute.isEmpty() || typeAttribute == "json"_s;
    return typeAttribute.isEmpty() && hasExtensionOfCode(path);
}

static bool isNeverCopied(Zig::GlobalObject* globalObject, FilesOfApp& files, const String& key)
{
    if (files.roots.contains(key))
        return true;
    if (isFileOfApp(globalObject, files, key)) {
        if (!files.hasShared.load())
            findSharedFiles(globalObject, files);
        if (files.shared.contains(key))
            return true;
    }
    auto& plugins = globalObject->onLoadPlugins;
    if (!plugins.hasVirtualModules()) [[likely]]
        return false;
    ModuleLocker moduleLocker;
    return plugins.hasVirtualModules() && plugins.virtualModules->contains(key);
}

static JSScope* scopeOfFrame(StackVisitor& visitor)
{
    CodeBlock* code = visitor->codeBlock();
    if (!code || code->unlinkedCodeBlock()->isBuiltinFunction() || !visitor->callee().isCell())
        return nullptr;
    auto* callee = dynamicDowncast<JSCallee>(visitor->callee().asCell());
    return callee ? callee->scope() : nullptr;
}

// Goes by the file's innermost frame, since a hook on Module.prototype.require can be in between.
static bool isAtTopLevelOfFile(Zig::GlobalObject* globalObject, const String& key)
{
    VM& vm = globalObject->vm();
    bool isTopLevel = false;
    StackVisitor::visit(vm.topCallFrame, vm, [&](StackVisitor& visitor) {
        JSScope* scope = scopeOfFrame(visitor);
        CodeBlock* code = visitor->codeBlock();
        if (!scope || code->codeType() == EvalCode || pathOfModuleKey(code->ownerExecutable()->sourceURL()) != pathOfModuleKey(key))
            return IterationStatus::Continue;
        // evaluateCommonJSModuleOnce() calls the wrapper on the module.
        isTopLevel = code->codeType() != FunctionCode || (scope == globalObject->globalScope() && visitor->callerIsEntryFrame() && visitor->callFrame()->thisValue() && visitor->callFrame()->thisValue().inherits<JSCommonJSModule>());
        return IterationStatus::Done;
    });
    return isTopLevel;
}

JSModuleGraph* moduleGraphOfCallingCopy(VM& vm)
{
    JSModuleGraph* graph = nullptr;
    StackVisitor::visit(vm.topCallFrame, vm, [&](StackVisitor& visitor) {
        JSScope* scope = scopeOfFrame(visitor);
        if (!scope)
            return IterationStatus::Continue;
        graph = moduleGraphForScope(scope);
        return IterationStatus::Done;
    });
    return graph && graph->isOfThread() ? graph : nullptr;
}

static JSThread* threadThatLoadsCopies(Zig::GlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    return vm.isThreadVM() && globalObject->m_threadModules ? vm.groupMember()->thread : nullptr;
}

// The shared require map serves as the ThreadLocal.
JSModuleGraph* moduleGraphOfCurrentThread(Zig::GlobalObject* globalObject)
{
    JSThread* thread = threadThatLoadsCopies(globalObject);
    return thread ? dynamicDowncast<JSModuleGraph>(thread->locals(globalObject->vm())->get(globalObject->requireMap())) : nullptr;
}

// `key` is null for any module that is copied.
static JSModuleGraph* moduleGraphForSharedFile(Zig::GlobalObject* globalObject, const String& requester, const String& key)
{
    VM& vm = globalObject->vm();
    JSThread* thread = threadThatLoadsCopies(globalObject);
    if (!thread)
        return nullptr;
    JSModuleGraph* graph = moduleGraphOfCurrentThread(globalObject);
    Ref files = graph ? Ref { graph->filesOfApp() } : currentFilesOfApp(globalObject);
    if (!isFileOfApp(globalObject, files, requester) || (!key.isNull() && isNeverCopied(globalObject, files, key)) || isAtTopLevelOfFile(globalObject, requester))
        return nullptr;
    if (!graph) {
        graph = JSModuleGraph::createForThread(globalObject, WTF::move(files));
        thread->locals(vm)->set(vm, globalObject->requireMap(), graph);
    }
    return graph;
}

JSModuleGraph* moduleGraphForLoad(Zig::GlobalObject* globalObject, JSModuleGraph* graph, const String& requester, const String& key, const String& typeAttribute)
{
    if (graph ? !graph->isOfThread() : !threadThatLoadsCopies(globalObject))
        return graph;
    if (!isKindOfFileThatIsCopied(key, typeAttribute))
        return nullptr;
    if (graph)
        return isNeverCopied(globalObject, graph->filesOfApp(), key) ? nullptr : graph;
    return moduleGraphForSharedFile(globalObject, requester, key);
}

JSModuleGraph* moduleGraphForRequireCache(Zig::GlobalObject* globalObject, const String& requester)
{
    return moduleGraphForSharedFile(globalObject, requester, String());
}

JSValue runModuleInItsTurn(Zig::GlobalObject* globalObject, JSModuleGraph* graph, JSValue keyValue, const ScopedLambda<JSValue()>& run)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* state = globalObject->m_threadModules.get();
    String key = state && keyValue && keyValue.isString() ? asString(keyValue)->tryGetValue().data : String();
    if (!key.contains(folderOfInstalledPackages) || (graph && (!graph->isOfThread() || isFileOfApp(globalObject, graph->filesOfApp(), key))))
        RELEASE_AND_RETURN(scope, run());

    String path = pathOfModuleKey(key).toString();
    Locker locker { state->lock };
    if (graph)
        state->copiedFilesOfPackages.add(path);
    bool isCopied = graph || state->copiedFilesOfPackages.contains(path);
    locker.unlockEarly();
    if (!isCopied)
        RELEASE_AND_RETURN(scope, run());

    ModuleClaim turn { vm, Identifier::fromString(vm, makeString("turn:"_s, path)) };
    RETURN_IF_EXCEPTION(scope, {});
    // The shared module may have begun before there was a copy.
    if (graph) {
        ModuleClaim::waitFor(vm, ModuleClaim::pathIn(vm, globalObject->globalScope(), Identifier::fromString(vm, key)).impl());
        RETURN_IF_EXCEPTION(scope, {});
        if (auto* shared = findSharedRecord(globalObject, key)) {
            ModuleClaim::waitFor(vm, shared);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }
    RELEASE_AND_RETURN(scope, run());
}

String typeAttributeOf(const ScriptFetchParameters* parameters)
{
    switch (parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript) {
    case ScriptFetchParameters::Type::HostDefined:
        return parameters->hostDefinedImportType();
    case ScriptFetchParameters::Type::JSON:
        return "json"_s;
    case ScriptFetchParameters::Type::WebAssembly:
        return "webassembly"_s;
    default:
        return String();
    }
}

} // namespace Bun
