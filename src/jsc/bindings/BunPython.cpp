#include "BunPython.h"
#include "AsyncStackTrace.h"

#include "JSDOMConvertSequences.h"
#include "JSDOMConvertStrings.h"
#include "BunClientData.h"
#include "BunCompiledModules.h"
#include "BunProcess.h"
#include "EventNames.h"
#include "vm/NodeVMRunTermination.h"

#include "JSCommonJSModule.h"
#include "ModuleGraph.h"
#include "ModuleLoader.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSModuleEnvironment.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSModuleNamespaceObject.h>
#include <JavaScriptCore/JSModuleRecord.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/MicrotaskQueueInlines.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/PyHooks.h>
#include <fcntl.h>
#include <poll.h>
#include <sys/resource.h>

extern "C" void Bun__Process__exit(JSC::JSGlobalObject*, uint8_t);
extern "C" BunString Bun__inspect_singleline(JSC::JSGlobalObject*, JSC::JSValue);
extern "C" void Bun__Python__swapIdentity(uintptr_t*, bool isOwn);
extern "C" void Bun__Python__saveVariablesOfThread(JSC::VM::SaveVariable);
extern "C" void Bun__Python__didSwitchThreads();
extern "C" void Bun__Python__runJobs(JSC::JSGlobalObject*);
extern "C" int Bun__Python__depthOfCallbacks(JSC::JSGlobalObject*);
extern "C" void uws_swap_loop_of_thread(uintptr_t*);
extern "C" void Bun__StackCheck__didGrowStack();
extern "C" const char* Bun__Python__installation();
extern "C" const char* Bun__Python__executable();
extern "C" uint64_t Bun__Python__versionOfLibrary();
extern "C" bool Bun__Python__openEventLoop(JSC::JSGlobalObject*);
extern "C" void bun_remember_inherited_file_descriptors();
extern "C" void Bun__Python__holdLocks(bool);
extern "C" bool Bun__Python__hasWorkers(JSC::JSGlobalObject*);
extern "C" int Bun__Python__fileOfEventLoop(JSC::JSGlobalObject*, int first, bool vacates);
extern "C" void Bun__Python__didFork(JSC::JSGlobalObject*);
extern "C" void bun_hand_over_process();
extern "C" void Bun__exitLikeC();
extern "C" bool bun_is_own_thread(int);
extern "C" void bun_prepare_for_fork();
extern "C" bool Bun__Python__startLoadedMain(JSC::JSGlobalObject*, const BunString* script, bool isMain);
extern "C" bool Bun__Python__isDependency(JSC::JSGlobalObject*, const BunString* host);
extern "C" bool Bun__Python__setHostInExecutable(const BunString* path);
extern "C" bool Bun__Python__mount(const BunString* path, const BunString* site, bool& replaces, void* context, void (*)(void*, const char8_t*, size_t));
extern "C" void Bun__Python__setAliasOfRoot(const BunString*);
extern "C" BunString Bun__Python__respell(const BunString*, bool isForPython);
extern "C" BunString Bun__Python__findSite(const BunString* name);
extern "C" const char* Bun__Python__directoryOfCopies(uint64_t& version);
extern "C" int64_t Bun__Python__findFile(const char* path, size_t, const uint8_t*& contents, int64_t& modified, bool& isExecutable);
extern "C" bool Bun__Python__readFile(const char* path, size_t, uint8_t* contents, size_t);
extern "C" void Bun__Python__listDirectory(const char* path, size_t, void* context, void (*)(void*, const char*, size_t, bool));
extern "C" bool Bun__Python__watchFile(const char* path, size_t);
extern "C" JSC::EncodedJSValue Bun__Python__resolve(JSC::JSGlobalObject*, const BunString* specifier, const BunString* from);
extern "C" JSC::EncodedJSValue Bun__Process__getArgv(JSC::JSGlobalObject*);
extern "C" bool Bun__Python__isEvaluating(JSC::JSGlobalObject*);
extern "C" void Bun__Python__didChangeDirectory(JSC::JSGlobalObject*);
extern "C" bool Bun__Python__mayRestart();
extern "C" void bun_remember_environment();
extern "C" void Bun__Python__runEventLoopOnce(JSC::JSGlobalObject*);
extern "C" void Bun__Python__wakeEventLoop(JSC::JSGlobalObject*);
extern "C" void Bun__Python__keepEventLoopAlive(JSC::JSGlobalObject*, bool);
extern "C" unsigned Bun__JSC_onBeforeWait(JSC::VM*, uint64_t nowNs, int* releasedHeapAccess);
extern "C" void Bun__EventLoop__enter(JSC::JSGlobalObject*);
extern "C" void Bun__EventLoop__exit(JSC::JSGlobalObject*);

namespace Bun {
using namespace JSC;

// Origins by the name of the module in Python, functions that load by referrer and specifier, and module records by key.
static JSObject* bundledModules(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    auto& name = WebCore::builtinNames(vm).modulesForPythonPrivateName();
    if (!globalObject->getDirect(vm, name))
        globalObject->putDirect(vm, name, constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure()));
    return asObject(globalObject->getDirect(vm, name));
}

static String pathOfBundled(const String& path)
{
    size_t end = path.startsWith("/$bunfs/"_s) ? path.find("/site-packages/"_s) : notFound;
    if (end == notFound)
        return path;
    auto* globalObject = defaultGlobalObject();
    JSValue site = bundledModules(globalObject)->getDirect(globalObject->vm(), Identifier::fromString(globalObject->vm(), path.left(end + 15)));
    return site && site.isString() ? makeString(asString(site)->tryGetValue().data, StringView(path).substring(end + 15)) : path;
}

static JSValue exchangeMark(JSGlobalObject* globalObject, const String& key, JSValue value)
{
    auto name = Identifier::fromString(globalObject->vm(), makeString('\3', key));
    JSValue old = bundledModules(globalObject)->getDirect(globalObject->vm(), name);
    bundledModules(globalObject)->putDirect(globalObject->vm(), name, value);
    return old;
}

enum class Replaces { Nothing, OtherBuild, Itself };

// `files` gets those that the build has not brought before.
static void mountBundle(JSGlobalObject* globalObject, const URL& base, const String& siteAndHost, JSValue archives, JSObject* modules, Replaces replaced, bool& replaces, Vector<String>& files)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t colon = siteAndHost.find(':');
    String nameOfSite = siteAndHost.left(colon), host = siteAndHost.substring(colon + 1), bundledSite;
    BunString argument = Bun::toString(nameOfSite);
    String site = Bun__Python__findSite(&argument).transferToWTFString();
    auto moved = [&](const String& text) { return bundledSite.isNull() ? text : makeStringByReplacingAll(text, bundledSite, makeString(site, '/')); };
    Vector<String> places;
    String build = URL(base, host).fileSystemPath();
    auto isNew = [&](const String& path) { return (!exchangeMark(globalObject, makeString(build, path), jsBoolean(true)) || replaced == Replaces::Itself) && vm.pythonRuntime; };
    auto note = [](void* files, const char8_t* name, size_t size) { static_cast<Vector<String>*>(files)->append(makeString("/$bunfs/"_s, String::fromUTF8(std::span(name, size)))); };
    bool replacesOtherBuild = replaced == Replaces::OtherBuild;
    auto mark = Bun__Python__isDependency(globalObject, &(argument = Bun::toString(build))) ? "+"_s : ""_s;
    if (argument = Bun::toString(host); !host.isEmpty() && !Bun__Python__setHostInExecutable(&argument))
        places.append(makeString(mark, build));
    forEachInIterable(globalObject, archives, [&](VM&, JSGlobalObject*, JSValue archive) {
        String path = archive.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        if (BunString alias = Bun::toString(path); path.startsWith('='))
            return Bun__Python__setAliasOfRoot(&alias);
        if (path.endsWith("/site-packages/"_s) && !site.isEmpty())
            bundledModules(globalObject)->putDirect(vm, Identifier::fromString(vm, bundledSite = path), jsString(vm, makeString(site, '/')));
        path = path.startsWith('/') ? moved(path) : URL(base, path).fileSystemPath();
        if (path.endsWith('/'))
            return places.append(makeString(mark, path));
        BunString name = Bun::toString(path), destination = Bun::toString(site);
        if (!Bun__Python__mount(&name, &destination, replacesOtherBuild, &files, isNew(path) ? +note : nullptr))
            throwException(globalObject, scope, createError(globalObject, makeString("Cannot unpack "_s, path)));
    });
    RETURN_IF_EXCEPTION(scope, );
    Py::didMountPackages(places);
    replacesOtherBuild |= exchangeMark(globalObject, build, jsBoolean(true)) == jsBoolean(true);
    exchangeMark(globalObject, build, jsBoolean(replacesOtherBuild));
    replaces |= replacesOtherBuild || replaced == Replaces::Itself;
    PropertyNameArrayBuilder names(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    modules->methodTable()->getOwnPropertyNames(modules, globalObject, names, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, );
    for (auto& name : names) {
        if (name.isEmpty() || name.string().startsWith('\3') || name.string().startsWith("python:bundled:"_s))
            continue;
        if (name.string().startsWith("/\0/$bunfs/"_span) && isNew(name.string()))
            files.append(name.string().string().substring(2));
        JSValue value = modules->get(globalObject, name);
        RETURN_IF_EXCEPTION(scope, );
        bundledModules(globalObject)->putDirectMayBeIndex(globalObject, Identifier::fromString(vm, moved(name.string())), value.isString() ? jsString(vm, moved(asString(value)->tryGetValue())) : value);
        RETURN_IF_EXCEPTION(scope, );
    }
}

// A program may have no use for Python this time.
static JSArray* bundlesToMount(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    if (!bundledModules(globalObject)->getDirect(vm, vm.propertyNames->emptyIdentifier))
        bundledModules(globalObject)->putDirect(vm, vm.propertyNames->emptyIdentifier, JSArray::create(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous)));
    return asArray(bundledModules(globalObject)->getDirect(vm, vm.propertyNames->emptyIdentifier));
}

static bool mountBundles(VM& vm)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(vm);
    JSArray* waiting = bundlesToMount(globalObject);
    JSC::Exception* failure = nullptr;
    bool replaces = false;
    Vector<String> files;
    for (unsigned i = 0; i < waiting->length(); i += 5) {
        auto part = [&](unsigned index) { return waiting->getDirectIndex(globalObject, i + index); };
        mountBundle(globalObject, URL(asString(part(0))->tryGetValue()), asString(part(1))->tryGetValue(), part(2), asObject(part(3)), static_cast<Replaces>(part(4).asInt32()), replaces, files);
        failure = failure ?: scope.exception();
        if (!scope.tryClearException())
            return false;
    }
    waiting->setLength(globalObject, 0);
    RETURN_IF_EXCEPTION(scope, false);
    if (replaces && !files.isEmpty()) {
        JSValue list = WebCore::toJS<WebCore::IDLSequence<WebCore::IDLDOMString>>(*globalObject, *globalObject, files);
        RETURN_IF_EXCEPTION(scope, false);
        Py::forgetProgram(vm, list);
        RETURN_IF_EXCEPTION(scope, false);
    }
    return !failure || !throwException(globalObject, scope, failure);
}

static String tryResolve(JSGlobalObject* globalObject, StringView directory, const String& name)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(getVM(globalObject));
    String referrer = makeString(directory, "/[python]"_s);
    BunString from = Bun::toString(referrer), specifier = Bun::toString(name);
    JSValue result = JSValue::decode(Bun__Python__resolve(globalObject, &specifier, &from));
    (void)scope.tryClearException();
    return result && result.isString() ? asString(result)->tryGetValue().data : String();
}

static constexpr auto packages = "/node_modules/"_s;

static bool isDirectory(const String& path)
{
    return FileSystem::fileTypeFollowingSymlinks(path) == FileSystem::FileType::Directory;
}

static String realPath(const String& path)
{
    char buffer[PATH_MAX];
    return realpath(byteCast<char>(path.utf8().data()), buffer) ? String::fromUTF8(buffer) : path;
}

static bool hasScripts(const String& directory)
{
    return FileSystem::listDirectory(directory).containsIf([](auto& name) { return name.endsWith("js"_s) || name.endsWith("ts"_s) || name.endsWith("sx"_s); });
}

static bool hasExportsBelow(const String& path, size_t startOfPackage)
{
    size_t end = path.find('/', path[startOfPackage] == '@' ? path.find('/', startOfPackage) + 1 : startOfPackage);
    auto text = end == notFound ? std::nullopt : FileSystem::readEntireFile(makeString(path.left(end), "/package.json"_s));
    return text && String::fromUTF8(text->span()).contains(makeString("\"."_s, path.substring(end), '/'));
}

static String locationsOfPackage(const String& path)
{
    String real = realPath(path);
    return real.contains(packages) ? makeString('\0', real) : makeString('\0', real, '\0', path);
}

static String resolveSpelling(JSGlobalObject* globalObject, const String& location, const String& name, bool isTopLevel)
{
    if (location.startsWith("node:"_s) || location.startsWith("bun:"_s)) {
        String builtin = tryResolve(globalObject, "."_s, makeString(location, name));
        return builtin.isNull() ? builtin : makeString(builtin, '\0', builtin, '/');
    }
    String path = makeString(location, '/', name);
    if (size_t end = isTopLevel ? notFound : path.reverseFind(packages); end != notFound) {
        String exported = tryResolve(globalObject, path.left(end), path.substring(end + packages.length()));
        if (!exported.isNull() || hasExportsBelow(path, end + packages.length()))
            return makeString(exported, locationsOfPackage(path));
    }
    if (String file = tryResolve(globalObject, location, makeString("./"_s, name)); !file.isNull() && !file.endsWith(makeString('/', name)))
        return isDirectory(path) ? makeString(file, '\0', path) : file;
    if (name.contains('-') && hasScripts(path))
        return makeString('\0', path);
    if (!isTopLevel)
        return {};
    String locations;
    for (ASCIILiteral mark : { "@"_s, ""_s }) {
        for (size_t end = location.length(); end != notFound; end = end ? location.reverseFind('/', end - 1) : notFound) {
            if (String found = makeString(location.left(end), packages, mark, name); isDirectory(found)) {
                locations = makeString(locations, locationsOfPackage(found));
                break;
            }
        }
    }
    String package = tryResolve(globalObject, location, name);
    if (!locations.isNull())
        return makeString(package, locations);
    return package.isNull() || package.startsWith("node:"_s) || package.startsWith("bun:"_s) ? String() : makeString(package, '\0', location, packages, name);
}

static JSValue resolve(JSGlobalObject* globalObject, JSString* locationString, JSString* nameString, bool isTopLevel)
{
    String location = locationString->tryGetValue(), name = nameString->tryGetValue();
    if (!location.startsWith('/') && isTopLevel)
        location = realPath(location.isEmpty() ? "."_s : location);
    String found = resolveSpelling(globalObject, location, name, isTopLevel);
    if (found.isNull() && name.contains('_'))
        found = resolveSpelling(globalObject, location, makeStringByReplacingAll(name, '_', '-'), isTopLevel);
    if (found.isNull() && name.endsWith('_') && name.length() > 1)
        found = resolveSpelling(globalObject, location, name.left(name.length() - 1), isTopLevel);
    return found.isNull() ? JSValue() : jsString(getVM(globalObject), found);
}

static JSModuleLoader* moduleLoader(JSGlobalObject* globalObject)
{
    return testFileModuleLoader(defaultGlobalObject(globalObject));
}

static String respelled(const String& path, bool isForPython)
{
    BunString argument = Bun::toString(path);
    return Bun__Python__respell(&argument, isForPython).transferToWTFString();
}

String keyOfPythonFileInExecutable(const String& path)
{
    return path.startsWith('/') && path.endsWith(".py"_s) && mountBundles(defaultGlobalObject()->vm()) ? makeString("python:"_s, respelled(path, true)) : String();
}

static AbstractModuleRecord* recordOf(JSGlobalObject* globalObject, JSString* origin)
{
#if ENABLE(AOT)
    if (auto compiled = hasCompiledModules() ? AOT::findModule(respelled(origin->tryGetValue(), false)) : std::nullopt)
        return AOT::moduleRecordIfRunning(globalObject, *compiled);
#endif
    auto* entry = moduleLoader(globalObject)->getRegisteredMayBeNull(Identifier::fromString(getVM(globalObject), origin->tryGetValue()), ScriptFetchParameters::Type::JavaScript);
    return entry ? entry->record() : nullptr;
}

static bool isMain(AbstractModuleRecord* record)
{
    BunString key = Bun::toString(record->moduleKey().string());
    return Bun__VM__isMainModule(defaultGlobalObject(record->vm())->bunVM(), &key);
}

static bool startIfMain(AbstractModuleRecord* record)
{
    BunString key = Bun::toString(record->moduleKey().string());
    return !isBunTest && isMain(record) && Bun__Python__startLoadedMain(record->realm(), &key, true);
}

bool isKeyOfPythonModule(StringView key)
{
    return key.startsWith("python:"_s) || key.left(key.find('?')).endsWith(".py"_s);
}

bool isKeyOfPythonLibrary(StringView key)
{
    return key.startsWith("python:"_s) && !key.startsWith("python:/"_s);
}

static Py::WatchedImports importsToWatch(JSGlobalObject* globalObject)
{
    auto* global = defaultGlobalObject(globalObject);
    if (isBunTest || global->mockModule.mockModuleStructure.isInitialized())
        return Py::WatchedImports::All;
    return global->onLoadPlugins.hasVirtualModules() || !global->onLoadPlugins.isEmpty() ? Py::WatchedImports::First : Py::WatchedImports::None;
}

static JSObject* holderOf(JSGlobalObject* globalObject, JSString* keyString, int createsOrReplaces)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* loader = moduleLoader(globalObject);
    JSMap* requireMap = testFileRequireMap(defaultGlobalObject(globalObject));
    auto key = Identifier::fromString(vm, keyString->tryGetValue());
    auto* record = recordOf(globalObject, keyString);
    bool isPython = isKeyOfPythonModule(key.string());
    if (isPython && createsOrReplaces > !!record) {
        if (auto* entry = loader->getRegisteredMayBeNull(key, ScriptFetchParameters::Type::JavaScript); entry && entry->status() > ModuleRegistryEntry::Status::Fetching)
            loader->removeEntry(key);
        auto* created = Py::createModuleRecord(globalObject, loader, key);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (record) {
            created->resolvedRequests() = record->resolvedRequests();
            requireMap->remove(globalObject, keyString);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        created->setStatus(CyclicModuleRecord::Status::Unlinked);
        auto* entry = loader->ensureRegistered(globalObject, key, ScriptFetchParameters::Type::JavaScript);
        entry->provideModule(vm, created);
        entry->markLoaded();
        didBeginToLoadModule(defaultGlobalObject(globalObject), key.string());
        return created;
    }
    if (!record && createsOrReplaces && (key.string().startsWith("node:"_s) || key.string().startsWith("bun:"_s))) {
        loader->loadModuleSync(globalObject, key, nullptr, nullptr);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return recordOf(globalObject, keyString);
    }
    if (isPython || (record && (record->inherits<CyclicModuleRecord>() || record->hasLiveExports())))
        return record;
    JSValue required = requireMap->get(globalObject, keyString);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return required.isObject() ? asObject(required) : record;
}

static Py::Replacement replacementOf(JSGlobalObject* globalObject, JSString* keyString)
{
    using enum Py::Replacement;
    auto* global = defaultGlobalObject(globalObject);
    auto* virtualModules = global->onLoadPlugins.virtualModules.get();
    if (!keyString)
        return (virtualModules && !virtualModules->isEmpty()) || !global->onLoadPlugins.isEmpty() || !global->onLoadPlugins.runningModuleMocks.isEmpty() ? VirtualModule : None;
    String key = keyString->tryGetValue();
    if (key.endsWith('.'))
        return virtualModules && std::ranges::any_of(virtualModules->keys(), [&](auto& other) { return other.startsWith(key); }) ? VirtualModule : None;
    BunString name = Bun::toString(key);
    auto* record = recordOf(globalObject, keyString);
    if (!isKeyOfPythonModule(key))
        return findModuleMock(global, &name) || key.endsWith("?mocked"_s) || (record && record->hasLiveExports()) ? VirtualModule : None;
    if (record && record->isPythonModule())
        return findModuleMock(global, &name) ? Patch : None;
    if (record || (virtualModules && virtualModules->contains(key)))
        return VirtualModule;
    return hasOnLoadPluginFor(global, key) ? Plugin : None;
}

extern "C" bool Bun__Python__isUpToPlugin(JSGlobalObject* globalObject, const BunString* path)
{
    return hasOnLoadPluginFor(defaultGlobalObject(globalObject), path->toWTFString());
}

// The processes that Python starts need the plugins too.
extern "C" void Bun__Python__didPreload(JSGlobalObject* globalObject, const BunString* path)
{
    if (!isBunTest && (importsToWatch(globalObject) != Py::WatchedImports::None || !defaultGlobalObject(globalObject)->onResolvePlugins.isEmpty()))
        Py::didMountPackages({ path->toWTFString() });
}

static JSValue redirect(JSGlobalObject* globalObject, JSString* key, JSString* importer)
{
    auto* global = defaultGlobalObject(globalObject);
    String result = packageImportKey(global, key->tryGetValue(), importer->tryGetValue(), true);
    return jsString(getVM(global), global->onLoadPlugins.runningModuleMocks.isEmpty() ? result : keyOfImportWhileModuleMocksRun(global, result, importer->tryGetValue(), true));
}

static JSValue exportsBeforePatch(JSGlobalObject* globalObject, JSString* keyString)
{
    String key = keyString->tryGetValue();
    BunString name = Bun::toString(key);
    JSValue mock = findModuleMock(defaultGlobalObject(globalObject), &name);
    return mock ? requireOriginalOfModuleMock(defaultGlobalObject(globalObject), asObject(mock)) : jsUndefined();
}

static bool hasUnsettledMocks(JSGlobalObject* globalObject)
{
    auto* global = defaultGlobalObject(globalObject);
    auto* virtualModules = global->onLoadPlugins.virtualModules.get();
    return virtualModules && std::ranges::any_of(virtualModules->values(), [](auto& mock) { return !mock->isCallable() && !resultOfModuleMock(mock.get()); });
}

// For an import that cannot wait, the factory of a mock goes as far as it gets without the event loop.
static JSValue namespaceOf(JSGlobalObject* globalObject, JSString* key, bool runsOwnJobs, OptionSet<ModuleLoadFlag> flags = { ModuleLoadFlag::Evaluate, ModuleLoadFlag::Dynamic })
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSPromise* promise = nullptr;
    {
        VM::SynchronousModuleQueueScope queue(vm);
        vm.m_synchronousModuleQueue->isForImportCall = true;
        vm.m_synchronousModuleQueue->mayBeLeftPending = !runsOwnJobs;
        Ref jobs = globalObject->microtaskQueue(), otherJobs = MicrotaskQueue::create(vm);
        if (runsOwnJobs)
            jobs->moveTasksAfter(0, otherJobs);
        auto restoreJobs = makeScopeExit([&] { otherJobs->moveTasksAfter(0, jobs); });
        promise = moduleLoader(globalObject)->loadModule(globalObject, Identifier::fromString(vm, key->tryGetValue()), nullptr, nullptr, flags);
        RETURN_IF_EXCEPTION(scope, {});
        do {
            if (runsOwnJobs)
                jobs->performMicrotaskCheckpoint<false>(vm, [](JSGlobalObject*, JSGlobalObject*) {});
            RETURN_IF_EXCEPTION(scope, {});
            JSModuleLoader::drainSynchronousModuleQueue(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        } while (runsOwnJobs && !jobs->isEmpty());
    }
    evictModulesThatHaveLoaded(defaultGlobalObject(globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    if (promise->status() == JSPromise::Status::Fulfilled)
        return promise->result();
    if (promise->status() == JSPromise::Status::Rejected)
        return throwException(globalObject, scope, promise->result());
    moduleLoader(globalObject)->ensureRegistered(globalObject, Identifier::fromString(vm, key->tryGetValue()), ScriptFetchParameters::Type::JavaScript);
    JSObject* error = createAsyncModuleRequiredError(globalObject, key->tryGetValue());
    error->putDirect(vm, vm.propertyNames->promise, promise);
    return throwException(globalObject, scope, error);
}

static JSValue spyOn(JSGlobalObject* globalObject, JSString* key, PropertyName name)
{
    auto* record = defaultGlobalObject(globalObject)->mockModule.activeSpies ? recordOf(globalObject, key) : nullptr;
    auto* environment = record && !record->inherits<CyclicModuleRecord>() ? record->moduleEnvironmentMayBeNull() : nullptr;
    if (!environment)
        return {};
    auto& vm = getVM(globalObject);
    auto entry = environment->symbolTable()->get(name == vm.propertyNames->defaultKeyword ? vm.propertyNames->starDefaultPrivateName.impl() : name.uid());
    JSValue value = entry.isNull() ? JSValue() : environment->variableAt(entry.scopeOffset()).get();
    return value && value.isObject() && modelOfMockFunction(asObject(value)) ? value : JSValue();
}

static JSValue require(JSGlobalObject* globalObject, JSString* specifier, JSString* referrer, bool isAsync, bool isLastChance)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (JSValue load = bundledModules(globalObject)->getDirect(vm, Identifier::fromString(vm, makeString(referrer->tryGetValue().data, isAsync ? '\1' : '\0', specifier->tryGetValue().data))))
        RELEASE_AND_RETURN(scope, call(globalObject, load, ArgList {}, "The loader of a module is not a function"_s));
    if (referrer->tryGetValue()->startsWith("/$bunfs/"_s))
        referrer = jsString(vm, respelled(referrer->tryGetValue(), false));
    if (isAsync)
        RELEASE_AND_RETURN(scope, Zig::GlobalObject::moduleLoaderImportModule(globalObject, moduleLoader(globalObject), specifier, nullptr, SourceOrigin(URL::fileURLWithFileSystemPath(referrer->tryGetValue().data)), false));
    if (referrer->tryGetValue().data == "/"_s) {
        // Plugins may take their time, and leave the module to Python.
        if (String key = specifier->tryGetValue(); importsToWatch(globalObject) != Py::WatchedImports::None && !key.contains('?') && !key.endsWith(".node"_s)) {
            if (BunString name = Bun::toString(key); !findModuleMock(defaultGlobalObject(globalObject), &name) && !hasUnsettledMocks(globalObject) && !holderOf(globalObject, specifier, 0) && !scope.exception())
                namespaceOf(globalObject, specifier, false, {});
            RETURN_IF_EXCEPTION(scope, {});
            if (auto* record = recordOf(globalObject, specifier); record && record->isPythonModule())
                return jsNull();
        }
        if (isKeyOfPythonModule(specifier->tryGetValue().data) || replacementOf(globalObject, specifier) != Py::Replacement::None)
            RELEASE_AND_RETURN(scope, namespaceOf(globalObject, specifier, isLastChance && hasUnsettledMocks(globalObject)));
        if (hasUnsettledMocks(globalObject) && specifier->tryGetValue().data.startsWith('/') && !specifier->tryGetValue().data.endsWith(".node"_s) && !holderOf(globalObject, specifier, 0) && !scope.exception())
            namespaceOf(globalObject, specifier, isLastChance);
        RETURN_IF_EXCEPTION(scope, {});
    }
    JSObject* function = JSCommonJSModule::createBoundRequireFunction(vm, globalObject, referrer->tryGetValue(), testFileModuleGraph(defaultGlobalObject(globalObject)));
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer arguments;
    arguments.append(specifier);
    JSValue exports = call(globalObject, function, getCallData(function), jsUndefined(), arguments);
    RETURN_IF_EXCEPTION(scope, {});
    // Mocks treat it as imported.
    JSObject* holder = isBunTest && referrer->tryGetValue().data == "/"_s && !recordOf(globalObject, specifier) ? holderOf(globalObject, specifier, 0) : nullptr;
    RETURN_IF_EXCEPTION(scope, {});
    if (auto* module = holder ? dynamicDowncast<JSCommonJSModule>(holder) : nullptr; module && module->hasEvaluated && !specifier->tryGetValue().data.endsWith(".node"_s))
        namespaceOf(globalObject, specifier, false);
    RETURN_IF_EXCEPTION(scope, {});
    return exports;
}

static JSValue modelOf(JSObject* function)
{
    if (JSValue model = modelOfMockFunction(function))
        return model;
    String name = function->type() == InternalFunctionType ? uncheckedDowncast<InternalFunction>(function)->name() : String();
    return name == "Expect"_s || name == "ExpectTypeOf"_s || name == "CString"_s ? jsUndefined() : function;
}

static JSValue variables(JSGlobalObject* globalObject, bool asShown)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto* global = defaultGlobalObject(globalObject);
    JSValue shown = asShown && global->hasProcessObject() ? global->processObject()->get(global, WebCore::builtinNames(global->vm()).envPublicName()) : jsUndefined();
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, shown.isObject() ? shown : global->processEnvObject());
}

// What is not in force: the inherited limit, or the one that JavaScript counts on.
static std::optional<rlimit> otherFileLimit;
static void swapFileLimits()
{
    if (rlimit current; otherFileLimit && !getrlimit(RLIMIT_NOFILE, &current) && current.rlim_cur != otherFileLimit->rlim_cur && !setrlimit(RLIMIT_NOFILE, &*otherFileLimit))
        otherFileLimit = current;
    else
        otherFileLimit = {};
}

void setOptionsForPython()
{
    if (otherFileLimit)
        WTF::Thread::setSurvivesFailedCreation(), Py::reserveWithinLimits();
}

extern "C" void Bun__Python__rememberInheritedState()
{
    getrlimit(RLIMIT_NOFILE, &otherFileLimit.emplace());
#if OS(LINUX)
    bun_remember_inherited_file_descriptors();
#endif
}

static void swapIdentity(std::array<uintptr_t, 8>& identity, bool isOwn)
{
    if (isOwn)
        WebCore::eventNames();
    Bun__Python__swapIdentity(identity.data(), isOwn);
    uws_swap_loop_of_thread(&identity[6]);
    WebCore::swapEventNames(reinterpret_cast<const WebCore::EventNames*&>(identity[7]));
}

static void saveVariablesOfThread(JSGlobalObject* realm, VM::SaveVariable save)
{
    static constexpr void* null = nullptr;
    Bun__Python__saveVariablesOfThread(save);
    save(&defaultGlobalObject(realm->vm())->m_currentHandleScopeImpl, sizeof(null), &null);
}

static void didFork(JSGlobalObject* globalObject)
{
    Bun__Python__didFork(globalObject);
    auto& vm = getVM(globalObject);
    auto* global = defaultGlobalObject(globalObject);
    if (!global->hasProcessObject())
        return;
    for (auto [name, value] : { std::pair { "pid"_s, getpid() }, { "ppid"_s, getppid() } }) {
        if (JSValue old = global->processObject()->getDirect(vm, Identifier::fromString(vm, name)); old && old.isNumber())
            global->processObject()->putDirect(vm, Identifier::fromString(vm, name), jsNumber(value));
    }
}

static void describeEmbedder()
{
    Py::embedder = {
        .swapIdentity = swapIdentity,
        .saveVariablesOfThread = saveVariablesOfThread,
        .didSwitchThreads = [](JSGlobalObject* realm) { Bun__Python__didSwitchThreads(), realm->vm().writeBarrier(defaultGlobalObject(realm->vm())); },
        .isStopping = [](JSGlobalObject* globalObject) { return !WebCore::clientData(globalObject->vm())->scriptAllowed(); },
        .isCutShort = NodeVMRunTermination::isThisThreadCutShort,
        .didGrowStack = Bun__StackCheck__didGrowStack,
        .exit = [](JSGlobalObject* globalObject, int code) { Bun__Process__exit(globalObject, code); },
        .willLoadLibrary = Bun__exitLikeC,
        .installation = Bun__Python__installation,
        .executable = Bun__Python__executable,
        .versionOfLibrary = Bun__Python__versionOfLibrary,
        .findFile = Bun__Python__findFile,
        .directoryOfCopies = Bun__Python__directoryOfCopies,
        .mountBundles = mountBundles,
        .pathOfBundled = pathOfBundled,
        .respell = respelled,
        .attachAsyncStack = attachAsyncStackFromPromise,
        .readFile = Bun__Python__readFile,
        .listDirectory = Bun__Python__listDirectory,
        .watchFile = Bun__Python__watchFile,
        .inspect = [](JSGlobalObject* globalObject, JSValue value) { return Bun__inspect_singleline(globalObject, value).transferToJS(globalObject); },
        .resolve = resolve,
        .resolveSpecifier = [](JSGlobalObject* globalObject, JSString* specifier, JSString* directory) -> JSValue { return jsString(getVM(globalObject), makeString(tryResolve(globalObject, directory->tryGetValue().data, specifier->tryGetValue()))); },
        .bundledModules = bundledModules,
        .require = require,
        .mainRealm = [](VM& vm) -> JSGlobalObject* { return defaultGlobalObject(vm); },
        .recordOf = recordOf,
        .isMain = isMain,
        .startIfMain = startIfMain,
        .importsToWatch = importsToWatch,
        .holderOf = holderOf,
        .replacementOf = replacementOf,
        .redirect = redirect,
        .exportsBeforePatch = exportsBeforePatch,
        .keyOfFile = [](JSGlobalObject* globalObject, JSString* path) -> JSValue { return jsString(getVM(globalObject), realPath(path->tryGetValue())); },
        .spyOn = spyOn,
        .modelOf = modelOf,
        .arguments = [](JSGlobalObject* globalObject, unsigned& first) { return first = !Bun__Python__isEvaluating(globalObject), JSValue::decode(Bun__Process__getArgv(globalObject)); },
        .variables = variables,
        .didChangeDirectory = [](JSGlobalObject* globalObject) { Bun__Python__didChangeDirectory(globalObject), Process::didChangeCwd(); },
        .contextIn = pythonContextIn,
        .withContext = asyncContextWithPythonContext,
        .openEventLoop = [](JSGlobalObject* globalObject) { return swapFileLimits(), otherFileLimit = {}, Bun__Python__openEventLoop(globalObject); },
        .holdLocks = Bun__Python__holdLocks,
        .hasWorkers = Bun__Python__hasWorkers,
        .fileOfEventLoop = Bun__Python__fileOfEventLoop,
        .didFork = didFork,
        .runEventLoopOnce = Bun__Python__runEventLoopOnce,
        .runJobs = Bun__Python__runJobs,
        .depthOfCallbacks = Bun__Python__depthOfCallbacks,
        .wakeEventLoop = Bun__Python__wakeEventLoop,
        .keepEventLoopAlive = Bun__Python__keepEventLoopAlive,
#if OS(LINUX)
        .isOwnThread = bun_is_own_thread,
#endif
    };
    if (Bun__Python__mayRestart())
        bun_remember_environment();
    WebCore::ScriptExecutionContext::prepareForFork();
#if OS(LINUX)
    bun_prepare_for_fork();
#endif
}

static void installEmbedder()
{
    static std::once_flag once;
    std::call_once(once, describeEmbedder);
}

static String askForKey(JSGlobalObject* globalObject, ASCIILiteral function, const String& key)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue result = isKeyOfPythonModule(key) ? Py::callRegistry(vm, function, { jsString(vm, key) }) : JSValue();
    (void)scope.tryClearException();
    return result && result.isString() ? asString(result)->tryGetValue().data : key;
}

String keyToMock(JSGlobalObject* globalObject, const String& key)
{
    if (isKeyOfPythonLibrary(key) || (isKeyOfPythonModule(key) && key.contains("/site-packages/"_s))) {
        installEmbedder();
        if (!Py::ensureRuntime(globalObject))
            return key;
    }
    return askForKey(globalObject, "key_to_mock"_s, key);
}

String keyToImport(JSGlobalObject* globalObject, const String& key)
{
    return askForKey(globalObject, "key_to_import"_s, key);
}

void guessImportsOfPythonModules(JSGlobalObject* globalObject, const String& key)
{
    auto& vm = getVM(globalObject);
    auto* requested = Py::embedder.require ? recordOf(globalObject, jsString(vm, key)) : nullptr;
    if (!requested || !requested->inherits<CyclicModuleRecord>() || uncheckedDowncast<CyclicModuleRecord>(requested)->isSCCEvaluated())
        return;
    Vector<String> keys;
    for (auto& entry : moduleLoader(globalObject)->moduleMap().values()) {
        auto* record = entry->record();
        if (record && record->isPythonModule() && record->resolvedRequests().isEmpty() && uncheckedDowncast<CyclicModuleRecord>(record)->status() <= CyclicModuleRecord::Status::Linked)
            keys.append(entry->key().string());
    }
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    for (auto& importer : keys) {
        if (Py::ensureRuntime(globalObject))
            askForKey(globalObject, "guess_imports"_s, importer);
        (void)scope.tryClearException();
    }
}

JSValue requirePythonModule(JSGlobalObject* globalObject, JSCommonJSModule* target, const String& key)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    installEmbedder();
    // In a cycle, Python knows the module.
    JSMap* requireMap = requireMapOf(defaultGlobalObject(globalObject), target->moduleGraph());
    bool wasListed = requireMap->remove(globalObject, target->filename());
    RETURN_IF_EXCEPTION(scope, {});
    JSValue module = Py::importFromJS(vm, key);
    RETURN_IF_EXCEPTION(scope, {});
    if (wasListed)
        requireMap->set(globalObject, target->filename(), target);
    RETURN_IF_EXCEPTION(scope, {});
    target->setExportsObject(module);
    target->hasEvaluated = true;
    return target;
}

static JSValue toWaitFor(JSGlobalObject* globalObject, JSPromise* promise, bool mayWait, JSValue importPromise, int64_t order)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool isTaken = (!promise || promise->status() == JSPromise::Status::Pending) && Py::isTakenAsItIs(vm, promise, order, importPromise);
    RETURN_IF_EXCEPTION(scope, {});
    if (isTaken || !promise || promise->status() == JSPromise::Status::Fulfilled)
        return jsUndefined();
    if (mayWait)
        return promise;
    promise->markAsHandled();
    if (promise->status() == JSPromise::Status::Rejected)
        return throwException(globalObject, scope, promise->result());
    JSObject* error = createTypeError(globalObject, "require() async module is unsupported. use \"await import()\" instead."_s);
    error->putDirect(vm, vm.propertyNames->promise, promise);
    return throwException(globalObject, scope, error);
}

// What the bundler makes of Python modules calls this. See _bun_build.py and RUNTIME_PYTHON.
JSC_DEFINE_HOST_FUNCTION(functionBunPython, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    installEmbedder();
    JSValue subject = callFrame->argument(0);
    bool flag = callFrame->argument(1).isTrue();
    if (!callFrame->argumentCount())
        return JSValue::encode(jsNumber(vm.incrementModuleAsyncEvaluationCount()));
    if (callFrame->argumentCount() == 1)
        RELEASE_AND_RETURN(scope, JSValue::encode(Py::bundledNamespace(globalObject, subject)));
    if (subject.inherits<JSModuleNamespaceObject>())
        RELEASE_AND_RETURN(scope, JSValue::encode(Py::importBundled(uncheckedDowncast<JSModuleNamespaceObject>(subject), flag, callFrame->argument(2), callFrame->argument(3), callFrame->argument(4).isTrue())));
    if (JSValue order = callFrame->argument(3); order.isAnyInt())
        RELEASE_AND_RETURN(scope, JSValue::encode(toWaitFor(globalObject, subject.isCell() ? dynamicDowncast<JSPromise>(subject) : nullptr, flag, callFrame->argument(2), order.asAnyInt())));
    if (subject.isNull()) {
        forEachInIterable(globalObject, callFrame->argument(1), [](VM&, JSGlobalObject* globalObject, JSValue name) { name.isString() ? Py::willImportBundledAgain(globalObject, asString(name)->tryGetValue(), false) : void(); });
        RETURN_IF_EXCEPTION(scope, {});
        RELEASE_AND_RETURN(scope, (Py::forgetProgram(vm, callFrame->argument(1)), encodedJSUndefined()));
    }
    String version = subject.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String name = version.substring(version.startsWith('@') * Py::lengthOfVersion);
    if (callFrame->argument(3).isObject()) {
        URL base = callFrame->callerSourceOrigin(vm).url();
        auto replaced = Replaces::Nothing;
        if (name != version) {
            JSValue first = callFrame->argument(2).get(globalObject, 0u);
            RETURN_IF_EXCEPTION(scope, {});
            String site = first.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (JSValue old = exchangeMark(globalObject, makeString(site, name), jsString(vm, version)); old && old.isString() && asString(old)->tryGetValue().data != version)
                replaced = Replaces::OtherBuild;
            if (exchangeMark(globalObject, makeString(base.path(), name), jsBoolean(true)))
                replaced = Replaces::Itself;
            Py::willImportBundledAgain(globalObject, version, true);
            RETURN_IF_EXCEPTION(scope, {});
        }
        JSArray* waiting = bundlesToMount(defaultGlobalObject(vm));
        JSValue host = callFrame->argument(1).isString() ? callFrame->argument(1) : jsEmptyString(vm);
        for (JSValue part : { JSValue(jsString(vm, base.string())), host, callFrame->argument(2), callFrame->argument(3), jsNumber(std::to_underlying(replaced)) }) {
            waiting->putDirectIndex(globalObject, waiting->length(), part);
            RETURN_IF_EXCEPTION(scope, {});
        }
        return encodedJSUndefined();
    }
    mountBundles(vm);
    RETURN_IF_EXCEPTION(scope, {});
    BunString script = Bun::toString(name = pathOfBundled(name));
    RELEASE_AND_RETURN(scope, JSValue::encode(jsBoolean(Bun__Python__startLoadedMain(globalObject, &script, flag))));
}

void setTextOfPythonModule(JSGlobalObject* globalObject, const String& key, const String& text)
{
    auto& vm = getVM(globalObject);
    auto name = Identifier::fromString(vm, makeString('\2', key));
    if (JSObject* texts = bundledModules(globalObject); !text.isEmpty() || texts->getDirect(vm, name)) {
        auto file = key.left(key.find('?')).utf8();
        Bun__Python__watchFile(byteCast<char>(file.data()), file.length());
        texts->putDirect(vm, name, jsString(vm, text));
        texts->putDirect(vm, Identifier::fromString(vm, "\2"_s), jsBoolean(true));
    }
}

JSSourceCode* createPythonModuleSourceCode(VM& vm, const String& key)
{
    installEmbedder();
    return JSSourceCode::create(vm, SourceCode(SyntheticSourceProvider::createForPython(key)));
}

extern "C" void Bun__Python__startMain(JSGlobalObject* globalObject, const char* const* arguments, size_t count, bool isHost, bool followsJS, bool isScript)
{
    installEmbedder();
    if (auto scope = DECLARE_TOP_EXCEPTION_SCOPE(getVM(globalObject)); isScript && !Py::publishVariables(globalObject))
        (void)scope.tryClearException();
    bun_hand_over_process();
    swapFileLimits();
    if (isHost)
        Py::hostProgram(globalObject, arguments[0], count - 1, arguments + 1);
    Py::startMain(globalObject, { arguments, count }, followsJS);
}

extern "C" int Bun__Python__runMain(JSGlobalObject* globalObject, bool mayRunAgain)
{
    return Py::runMain(getVM(globalObject), mayRunAgain);
}

extern "C" char* Bun__Python__realFile(const char* path)
{
    return Py::realFileIfEmbedded(path);
}

extern "C" void Bun__Python__willLoadLibrary()
{
    Py::willLoadLibraryForJavaScript();
}

extern "C" bool Bun__Python__mindsBlocking(VM* vm)
{
    return Py::mindsBlocking(*vm);
}

// These return false if they have thrown.
static bool whileOtherThreadsRun(VM& vm, const ScopedLambda<void()>& call)
{
    Py::whileOtherThreadsRun(vm, call);
    if (Py::mustStopBlocking(vm))
        vm.notifyNeedTermination();
    return !vm.hasExceptionsAfterHandlingTraps();
}

extern "C" bool Bun__Python__waitForFile(VM* vm, int file, int64_t nanoseconds)
{
    pollfd request { file, POLLIN };
    if (!Py::mindsBlocking(*vm) || poll(&request, 1, 0) > 0)
        return true;
    auto end = MonotonicTime::timePointFromNow(nanoseconds < 0 ? Seconds::infinity() : Seconds::fromNanoseconds(nanoseconds));
    return whileOtherThreadsRun(*vm, [&] {
        for (Seconds left; (left = end - MonotonicTime::now()) > 0_s && !Py::mustStopBlocking(*vm);) {
            if (poll(&request, 1, std::min<double>(std::ceil(left.milliseconds()), INT_MAX)) > 0)
                break;
        }
    });
}

static thread_local VM* blockedVM;
extern "C" bool Bun__Python__block(VM* vm, void (*call)(void*), void* context)
{
    return whileOtherThreadsRun(*vm, [&] { blockedVM = vm, call(context); });
}

extern "C" bool Bun__Python__mustStopBlocking()
{
    return Py::mustStopBlocking(*blockedVM);
}

extern "C" bool Bun__Python__waitForThreads(JSGlobalObject* globalObject)
{
    return Py::waitForThreads(globalObject->vm());
}

extern "C" int Bun__Python__finalize(JSGlobalObject* globalObject, int exitCode, bool isStoppedByParent)
{
    return Py::finalize(globalObject->vm(), exitCode, isStoppedByParent);
}

extern "C" bool Bun__Python__retire(VM* vm)
{
    return vm->pythonRuntime && (Py::retire(*vm), true);
}

extern "C" void Bun__TestFile__listModules(Zig::GlobalObject* globalObject, void (*visit)(const BunString*))
{
    auto& vm = getVM(globalObject);
    auto note = [&](const String& key) {
        BunString path = Bun::toString(key);
        visit(&path);
    };
    for (auto& entry : testFileModuleLoader(globalObject)->moduleMap().values())
        note(entry->key().string());
    auto* required = JSMapIterator::create(vm, globalObject->mapIteratorStructure(), testFileRequireMap(globalObject), IterationKind::Keys);
    for (JSValue key; required->next(globalObject, key);) {
        if (key.isString())
            note(asString(key)->tryGetValue());
    }
}

extern "C" int Bun__Python__waitForEvents(VM* vm, int eventLoop, const struct timespec* timeout, uint64_t nowNs)
{
    if (!vm->pythonRuntime) [[likely]]
        return false;
    Bun__JSC_onBeforeWait(vm, nowNs, nullptr);
    return Py::waitForEvents(eventLoop, timeout ? timeout->tv_sec * 1'000'000'000LL + timeout->tv_nsec : -1);
}

extern "C" void Bun__Python__handleEvents(JSGlobalObject* globalObject)
{
    if (!globalObject->vm().pythonRuntime) [[likely]]
        return;
    Bun__EventLoop__enter(globalObject);
    Py::handleEvents();
    Bun__EventLoop__exit(globalObject);
}

extern "C" bool Bun__Python__takeRequestToExit(EncodedJSValue value)
{
    return Py::takeRequestToExit(JSValue::decode(value));
}

extern "C" EncodedJSValue Bun__Python__formatException(bool hasColors, EncodedJSValue value)
{
    return JSValue::encode(Py::formatIfException(hasColors, JSValue::decode(value)));
}

}
