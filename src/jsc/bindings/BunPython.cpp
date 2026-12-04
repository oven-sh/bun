#include "BunPython.h"
#include "EventNames.h"
#include "vm/NodeVMRunTermination.h"

#include "JSCommonJSModule.h"
#include "ModuleGraph.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/PyHooks.h>
#include <sys/resource.h>

extern "C" void Bun__Process__exit(JSC::JSGlobalObject*, uint8_t);
extern "C" BunString Bun__inspect_singleline(JSC::JSGlobalObject*, JSC::JSValue);
extern "C" void Bun__Python__swapIdentity(uintptr_t*, bool isOwn);
extern "C" void Bun__Python__saveVariablesOfThread(JSC::VM::SaveVariable);
extern "C" void Bun__Python__didSwitchThreads();
extern "C" void Bun__Python__runJobs(JSC::JSGlobalObject*);
extern "C" void uws_swap_loop_of_thread(uintptr_t*);
extern "C" void Bun__StackCheck__didGrowStack();
extern "C" const char* Bun__Python__installation();
extern "C" const char* Bun__Python__executable();
extern "C" uint64_t Bun__Python__versionOfLibrary();
extern "C" bool Bun__Python__openEventLoop(JSC::JSGlobalObject*);
extern "C" void bun_remember_inherited_file_descriptors();
extern "C" void bun_hand_over_process();
extern "C" void Bun__exitLikeC();
extern "C" bool bun_is_own_thread(int);
extern "C" void bun_prepare_for_fork();
extern "C" uint8_t Bun__Python__runBundledMain(JSC::JSGlobalObject*, const BunString* script);
extern "C" bool Bun__Python__mount(const BunString* path);
extern "C" int64_t Bun__Python__findFile(const char* path, size_t, const uint8_t*& contents);
extern "C" bool Bun__Python__readFile(const char* path, size_t, uint8_t* contents);
extern "C" void Bun__Python__listDirectory(const char* path, size_t, void* context, void (*)(void*, const char*, size_t, bool));
extern "C" void Bun__Python__watchFile(const char* path, size_t);
extern "C" JSC::EncodedJSValue Bun__Python__resolve(JSC::JSGlobalObject*, const BunString* specifier, const BunString* from);
extern "C" void Bun__Python__runEventLoopOnce(JSC::JSGlobalObject*);
extern "C" void Bun__Python__wakeEventLoop(JSC::JSGlobalObject*);
extern "C" void Bun__Python__keepEventLoopAlive(JSC::JSGlobalObject*, bool);
extern "C" unsigned Bun__JSC_onBeforeWait(JSC::VM*, uint64_t nowNs, int* releasedHeapAccess);
extern "C" void Bun__EventLoop__enter(JSC::JSGlobalObject*);
extern "C" void Bun__EventLoop__exit(JSC::JSGlobalObject*);

namespace Bun {
using namespace JSC;

// Origins by the name of the module in Python, and functions that load by referrer and specifier.
static JSObject* bundledModules(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    auto& name = WebCore::builtinNames(vm).modulesForPythonPrivateName();
    if (!globalObject->getDirect(vm, name))
        globalObject->putDirect(vm, name, constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure()));
    return asObject(globalObject->getDirect(vm, name));
}

static JSValue tryResolve(JSGlobalObject* globalObject, StringView directory, StringView prefix, const String& name)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    String referrer = makeString(directory.isEmpty() ? "."_s : directory, "/[python]"_s);
    BunString from = Bun::toString(referrer);
    for (const String& spelling : { name, makeStringByReplacingAll(name, '_', '-') }) {
        String specifierText = makeString(prefix, spelling);
        BunString specifier = Bun::toString(specifierText);
        JSValue result = JSValue::decode(Bun__Python__resolve(globalObject, &specifier, &from));
        (void)scope.tryClearException();
        if (result && result.isString())
            return result;
    }
    return {};
}

// A location is a directory, the start of the name of a builtin module, or a directory and a package with a null character between them.
static JSValue resolve(JSGlobalObject* globalObject, JSString* locationString, JSString* nameString, bool isTopLevel)
{
    String location = locationString->tryGetValue();
    String name = nameString->tryGetValue();
    if (location.startsWith("node:"_s) || location.startsWith("bun:"_s))
        return tryResolve(globalObject, {}, location, name);
    if (size_t end = location.find(static_cast<char16_t>(0)); end != notFound)
        return tryResolve(globalObject, StringView(location).left(end), {}, makeString(StringView(location).substring(end + 1), '/', name));
    if (JSValue file = tryResolve(globalObject, location, "./"_s, name); file && !asString(file)->tryGetValue()->endsWith(makeString('/', name)))
        return file;
    JSValue package = isTopLevel ? tryResolve(globalObject, location, {}, name) : JSValue();
    return package && asString(package)->tryGetValue()->startsWith('/') ? package : JSValue();
}

static JSValue require(JSGlobalObject* globalObject, JSString* specifier, JSString* referrer, bool isAsync)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (JSValue load = bundledModules(globalObject)->getDirect(vm, Identifier::fromString(vm, makeString(referrer->tryGetValue().data, '\0', specifier->tryGetValue().data))))
        RELEASE_AND_RETURN(scope, call(globalObject, load, ArgList {}, "The loader of a module is not a function"_s));
    if (isAsync)
        RELEASE_AND_RETURN(scope, Zig::GlobalObject::moduleLoaderImportModule(globalObject, globalObject->moduleLoader(), specifier, nullptr, SourceOrigin(URL::fileURLWithFileSystemPath(referrer->tryGetValue().data)), false));
    JSObject* function = JSCommonJSModule::createBoundRequireFunction(vm, globalObject, referrer->tryGetValue());
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer arguments;
    arguments.append(specifier);
    RELEASE_AND_RETURN(scope, call(globalObject, function, getCallData(function), jsUndefined(), arguments));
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

static void describeEmbedder()
{
    Py::embedder = {
        .swapIdentity = swapIdentity,
        .saveVariablesOfThread = saveVariablesOfThread,
        .didSwitchThreads = [](JSGlobalObject* realm) { Bun__Python__didSwitchThreads(), realm->vm().writeBarrier(defaultGlobalObject(realm->vm())); },
        .mustTerminate = [](JSGlobalObject* globalObject) { return !WebCore::clientData(globalObject->vm())->scriptAllowed() || NodeVMRunTermination::isThisThreadCutShort(); },
        .didGrowStack = Bun__StackCheck__didGrowStack,
        .exit = [](JSGlobalObject* globalObject, int code) { Bun__Process__exit(globalObject, code); },
        .willLoadLibrary = Bun__exitLikeC,
        .installation = Bun__Python__installation,
        .executable = Bun__Python__executable,
        .versionOfLibrary = Bun__Python__versionOfLibrary,
        .findFile = Bun__Python__findFile,
        .readFile = Bun__Python__readFile,
        .listDirectory = Bun__Python__listDirectory,
        .watchFile = Bun__Python__watchFile,
        .inspect = [](JSGlobalObject* globalObject, JSValue value) { return Bun__inspect_singleline(globalObject, value).transferToJS(globalObject); },
        .resolve = resolve,
        .resolveSpecifier = [](JSGlobalObject* globalObject, JSString* specifier, JSString* directory) { return tryResolve(globalObject, directory->tryGetValue().data, {}, specifier->tryGetValue()); },
        .bundledOrigin = [](JSGlobalObject* globalObject, PropertyName name) { return bundledModules(globalObject)->getDirect(getVM(globalObject), name); },
        .require = require,
        .contextIn = pythonContextIn,
        .withContext = asyncContextWithPythonContext,
        .openEventLoop = [](JSGlobalObject* globalObject) { return swapFileLimits(), otherFileLimit = {}, Bun__Python__openEventLoop(globalObject); },
        .runEventLoopOnce = Bun__Python__runEventLoopOnce,
        .runJobs = Bun__Python__runJobs,
        .wakeEventLoop = Bun__Python__wakeEventLoop,
        .keepEventLoopAlive = Bun__Python__keepEventLoopAlive,
#if OS(LINUX)
        .isOwnThread = bun_is_own_thread,
#endif
    };
#if OS(LINUX)
    bun_prepare_for_fork();
#endif
}

static void installEmbedder()
{
    static std::once_flag once;
    std::call_once(once, describeEmbedder);
}

static JSValue importPythonModule(JSGlobalObject* globalObject, const String& pathOrName)
{
    installEmbedder();
    return Py::importFromJS(globalObject, jsString(getVM(globalObject), pathOrName));
}

JSValue requirePythonModule(JSGlobalObject* globalObject, JSCommonJSModule* target, const String& pathOrName)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    JSValue module = importPythonModule(globalObject, pathOrName);
    RETURN_IF_EXCEPTION(scope, {});
    target->setExportsObject(module);
    target->hasEvaluated = true;
    return target;
}

// What the bundler makes of a Python module calls this. See _bun_build.py.
JSC_DEFINE_HOST_FUNCTION(functionBunPython, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String specifier = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue parts[4];
    for (int i = 0; auto name : { "isMain"_s, "archives"_s, "origins"_s, "loaders"_s }) {
        parts[i++] = callFrame->argument(1).get(globalObject, Identifier::fromString(vm, name));
        RETURN_IF_EXCEPTION(scope, {});
    }
    auto [isMain, archives, origins, loaders] = parts;
    forEachInIterable(globalObject, archives, [&](VM&, JSGlobalObject*, JSValue archive) {
        String path = archive.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        if (path.startsWith("/$bunfs/"_s))
            return;
        path = URL(callFrame->callerSourceOrigin(vm).url(), path).fileSystemPath();
        BunString name = Bun::toString(path);
        if (!Bun__Python__mount(&name))
            throwException(globalObject, scope, createError(globalObject, makeString("Cannot read "_s, path)));
    });
    RETURN_IF_EXCEPTION(scope, {});
    Py::didMountPackages(vm);
    RETURN_IF_EXCEPTION(scope, {});
    for (JSValue table : { origins, loaders }) {
        JSObject* source = table.toObject(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        objectAssignGeneric(globalObject, vm, bundledModules(globalObject), source);
        RETURN_IF_EXCEPTION(scope, {});
    }
    if (!isMain.isTrue())
        RELEASE_AND_RETURN(scope, JSValue::encode(importPythonModule(globalObject, specifier)));
    BunString script = Bun::toString(specifier);
    if (uint8_t exitCode = Bun__Python__runBundledMain(globalObject, &script))
        Bun__Process__exit(globalObject, exitCode);
    RELEASE_AND_RETURN(scope, JSValue::encode(jsUndefined()));
}

static JSObject* appendExports(JSGlobalObject* globalObject, const String& pathOrName, Vector<Identifier, 4>& exportNames, MarkedArgumentBuffer& exportValues)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue module = importPythonModule(globalObject, pathOrName);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSValue names = Py::exportedNames(module);
    RETURN_IF_EXCEPTION(scope, nullptr);
    exportNames.append(vm.propertyNames->defaultKeyword);
    exportValues.append(module);
    forEachInIterable(globalObject, names, [&](VM&, JSGlobalObject*, JSValue name) {
        exportNames.append(asString(name)->toIdentifier(globalObject));
        exportValues.append(JSValue());
    });
    RETURN_IF_EXCEPTION(scope, nullptr);
    return module.getObject();
}

JSSourceCode* createPythonModuleSourceCode(VM& vm, const String& key, const String& pathOrName)
{
    auto generate = [pathOrName](JSGlobalObject* globalObject, Identifier, Vector<Identifier, 4>& names, MarkedArgumentBuffer& values) { return appendExports(globalObject, pathOrName, names, values); };
    return JSSourceCode::create(vm, SourceCode(SyntheticSourceProvider::createWithLazyExports(WTF::move(generate), SourceOrigin(), String(key))));
}

extern "C" int Bun__Python__runMain(JSGlobalObject* globalObject, const char* const* arguments, size_t count, bool isHost)
{
    installEmbedder();
    bun_hand_over_process();
    swapFileLimits();
    if (isHost)
        Py::hostProgram(globalObject, arguments[0], count - 1, arguments + 1);
    return Py::runMain(globalObject, { arguments, count });
}

extern "C" void Bun__Python__willLoadLibrary()
{
    Py::willLoadLibraryForJavaScript();
}

extern "C" bool Bun__Python__waitForThreads(JSGlobalObject* globalObject)
{
    return Py::waitForThreads(globalObject->vm());
}

extern "C" int Bun__Python__finalize(JSGlobalObject* globalObject, int exitCode)
{
    return Py::finalize(globalObject->vm(), exitCode);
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

extern "C" EncodedJSValue Bun__Python__formatException(EncodedJSValue value)
{
    return JSValue::encode(Py::formatIfException(JSValue::decode(value)));
}

}
