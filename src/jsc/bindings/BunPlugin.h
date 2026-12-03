#pragma once

#include "root.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/ArgList.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/Strong.h>
#include <JavaScriptCore/Weak.h>
#include <JavaScriptCore/WeakInlines.h>
#include <wtf/ListHashSet.h>
#include "helpers.h"

BUN_DECLARE_HOST_FUNCTION(jsFunctionBunPlugin);
BUN_DECLARE_HOST_FUNCTION(jsFunctionBunPluginClear);
BUN_DECLARE_HOST_FUNCTION(jsFunctionMockModuleFactoryResolve);
#if ENABLE(AOT)
BUN_DECLARE_HOST_FUNCTION(jsFunctionCompiledFactorySettled);
BUN_DECLARE_HOST_FUNCTION(jsFunctionCompiledFactoryFailed);
BUN_DECLARE_HOST_FUNCTION(jsFunctionSettleReplacedFactory);
#endif
BUN_DECLARE_HOST_FUNCTION(jsFunctionMockModuleFactoryReject);

namespace Zig {

using namespace JSC;

class GlobalObject;

class BunPlugin {
public:
    using VirtualModuleMap = WTF::HashMap<String, JSC::Strong<JSC::JSObject>>;

    // This is a list of pairs of regexps and functions to match against
    class Group {

    public:
        // JavaScriptCore/RegularExpression does exist however it does not JIT
        // We want JIT!
        // TODO: evaluate if using JSInternalFieldImpl(2) is faster
        Vector<JSC::Strong<JSC::RegExp>> filters = {};
        Vector<JSC::Strong<JSC::JSObject>> callbacks = {};
        BunPluginTarget target { BunPluginTargetBun };

        void append(JSC::VM& vm, JSC::RegExp* filter, JSC::JSObject* func);
        JSObject* find(JSC::JSGlobalObject* globalObj, String& path);
        void clear()
        {
            filters.clear();
            callbacks.clear();
        }
    };

    class Base {
    public:
        Group fileNamespace = {};
        Vector<String> namespaces = {};
        Vector<Group> groups = {};

        Group* group(const String& namespaceStr)
        {
            if (namespaceStr.isEmpty()) {
                return &fileNamespace;
            }

            for (size_t i = 0; i < namespaces.size(); i++) {
                if (namespaces[i] == namespaceStr) {
                    return &groups[i];
                }
            }

            return nullptr;
        }

        void append(JSC::VM& vm, JSC::RegExp* filter, JSC::JSObject* func, String& namespaceString);

        bool isEmpty() const { return fileNamespace.filters.isEmpty() && groups.isEmpty(); }

        void clear()
        {
            fileNamespace.clear();
            namespaces.clear();
            groups.clear();
        }
    };

    class OnLoad final : public Base {

    public:
        OnLoad()
            : Base()
        {
        }

        std::unique_ptr<VirtualModuleMap> virtualModules;
        bool mustDoExpensiveRelativeLookup = false;
        // Set right before requestImportModule(), to tell moduleLoaderResolve() it's a script's import(), which can't use NUL-prefixed keys.
        bool isResolvingImportCall = false;
        // What moduleLoaderResolve() returned then.
        String keyOfImportCall;
        struct RunningModuleMock {
            JSC::Strong<JSC::JSObject> mock;
            // The factory's source file, and every module imported from it (transitively) since the factory was called.
            String file;
            WTF::HashSet<String> importChain;
            // importChain keys that have a query, with it stripped, because import() names its importer without the query.
            WTF::HashSet<String> importChainWithoutQuery;
            // CommonJS files that a load had yet to run when the factory asked for them. See isImportCallLeftToLoad().
            Vector<String> filesOfLoads = {};
            // Those of them that were imported, and what any of them has required. They are in the chain for require(), which cannot wait.
            WTF::HashSet<String> importChainForRequire = {};
            // A require() has called the factory and does not wait for it.
            bool outlivesLoad { false };
            // Chain modules that were loaded or run with an import redirected to the original or a copy. Evicted once the factory stops running.
            Vector<String> givenTheOriginal = {};
            // Those of them that the loads under way share with the factory: ES modules that called import(), and modules that had run when a function of them asked.
            Vector<String> sharedWithLoads = {};
            // Modules and what they have required. False if only from functions that were called after the module had run.
            WTF::HashMap<std::pair<String, String>, bool> wasRequiredDuringRun = {};
            // isWaitingForModule()'s cache.
            WTF::HashSet<String> waitingModules = {};
            // importChain for imports by compiled code, which the loader does not see.
            WTF::BitVector compiledImportChain = {};
            // The same, without the mocked modules whose factories counted as asking too: those requests get the original.
            WTF::BitVector awaitedCompiledModules = {};
            WTF::BitVector compiledFilesOfLoads = {};
            WTF::BitVector compiledImportChainForRequire = {};
            // The moments of the calls.
            WTF::Vector<uint32_t, 1> importCallsLeftToLoads = {};
            // givenTheOriginal for compiled files that required the mocked file.
            WTF::Vector<uint32_t, 2> compiledRequirersGivenOriginal = {};
            WTF::Vector<uint32_t, 2> compiledRequirersGivenOriginalAfterRun = {};
            WTF::Vector<uint32_t, 2> compiledRequirersAfterRun = {};
        };
        // givenTheOriginal for compiled modules, by the specifier of the mock. They are evicted when the mock ends.
        WTF::HashMap<String, WTF::Vector<uint32_t, 2>> compiledModulesGivenOriginal = {};
        Vector<RunningModuleMock> runningModuleMocks = {};
        // Numbers the import() calls of compiled code and the factory calls, in order.
        uint32_t moduleMockSequenceNumber = 0;
#if ENABLE(AOT)
        // As of that number. See noteCompiledFilesOfLoads().
        std::pair<uint32_t, WTF::BitVector> compiledFilesImportedByLoads = {};
        uint32_t moduleMockCount = 0;
#endif
        // See waitForTurn().
        struct WaitingModuleMock {
            JSC::Strong<JSC::JSObject> mock;
            JSC::Strong<JSC::JSObject> turn;
            // The module at the top of the load that asked for the mock, and the mock's place in that load. 0 until the load has fetched all it can.
            String load;
            unsigned rank { 0 };
        };
        Vector<WaitingModuleMock> waitingModuleMocks = {};
        struct ModuleMockWithTurn {
            JSC::Strong<JSC::JSObject> mock;
            String load;
        };
        Vector<ModuleMockWithTurn> moduleMocksWithTurn = {};
        // The reactions that rankWaitingModuleMocks() leaves behind carry the number it had then, and do nothing if it has moved on.
        unsigned timesRanked = 0;
        // How many loads it found that were still being fetched. The end of each ranks again.
        unsigned loadsBeingFetched = 0;
        // A load has been asked for that it doesn't know of.
        bool hasNewLoad = false;
        bool willGiveTurns = false;
        // Something has happened that the ranks don't know of: a mock or a factory asks for a module, or a module has left the registry.
        bool ranksAreStale = false;
        // It comes ahead of the factories that follow it.
        bool hasFileThatWaitsForFactory = false;
        // Their mocks get no turn until the module of an earlier mock has been evaluated, unless another load asks for them.
        WTF::HashSet<String> loadsThatWaitForModuleOfMock = {};
        WTF::HashSet<String> modulesGivenTimeToRequestImports = {};
        // The first module of each load that import() or a factory started, oldest first.
        WTF::ListHashSet<String> loadRoots = {};
        // Those of them that a factory's file, but not the factory, called import() for while the factory ran.
        WTF::HashSet<String> loadRootsDuringFactories = {};
        // Fetch promises for those modules, kept until JSC registers them.
        WTF::HashMap<String, JSC::Strong<JSC::JSObject>> loadRootFetches = {};
        // The latest load that starts at each of them, once the call that starts it has returned.
        WTF::HashMap<String, JSC::Weak<JSC::JSPromise>> latestLoadOfRoot = {};
        // Preload mocks that the running test file replaced or removed. Restored when the file ends.
        Vector<JSC::Strong<JSC::JSObject>> displacedPreloadModuleMocks = {};
        // Modules a preload loaded that the running test file evicted. Restored when the file ends.
        WTF::HashMap<String, JSC::Strong<JSC::JSCell>> evictedPreloadModules = {};
        WTF::HashMap<String, JSC::Strong<JSC::JSCell>> evictedPreloadCommonJSModules = {};
        // Starts at 1 so that a missing testFileOfModule entry (0) means a preload fetched the module.
        unsigned testFile = 1;
        // The modules that have called mock.module(), vi.mock() and the like since the running test file started.
        WTF::HashSet<String> mockingModules = {};
        WTF::HashMap<String, unsigned> testFileOfModule = {};
        // A compiled file is in no require map. This is the file that required it first, if that runs from source.
        WTF::HashMap<String, String> requirersOfCompiledFiles = {};
        // Data files that a reset has evicted under a mock whose end restores their original, with the test file in which their next load does not show it yet.
        WTF::HashMap<String, unsigned> dataFilesResetUnderMocks = {};
        WTF::ListHashSet<String> modulesToEvictOnceLoaded = {};
        // Those of them that an import() which was under way has registered over a mock. require() never got them.
        WTF::HashSet<String> filesRegisteredOverMocks = {};
        // A factory has thrown under require(), and an import() of its module that was under way has yet to get the error.
        bool keepsFailureForCallsUnderWay = false;
        // The pending loads those modules are waiting for. Each gets exactly one reaction. Weak, so a load that never settles doesn't keep its global object alive.
        WTF::HashMap<JSC::JSPromise*, JSC::Weak<JSC::JSPromise>> loadsOfModulesToEvict = {};
        // Those that wait for the end of a walk over imports, which the end of another load does not let go.
        WTF::HashSet<String> modulesToEvictOnceWalkEnds = {};
        JSC::Weak<JSC::JSPromise> endOfWalk = {};
        // The mock a fetch in flight keeps resolving to, even if the mock is replaced or removed meanwhile (keepInFlightModuleMock).
        VirtualModuleMap moduleMocksBeingLoaded = {};
        // The names of Node.js modules that the program has stored something under in require.cache since the module was last mocked.
        WTF::HashSet<String> builtinNamesStoredOverMocks = {};
        // Modules that vi.importActual() was the first to load, under their own key because nothing mocked them yet.
        WTF::HashSet<String> loadedByImportActual = {};
        // Files whose module under the original's key became the original of a mock, with the test file that has the mock.
        WTF::HashMap<String, unsigned> filesWithRestoredOriginal = {};
        // Files that were mocked while an earlier module was under the original's key, with the test file that mocked them. When it ends, `bun test` gives that module the key back.
        WTF::HashMap<String, unsigned> filesWithEarlierOriginal = {};
        // Files that a preload ran and a test mocked over the mock of the preload's hook, with the last test file that did.
        WTF::HashMap<String, unsigned> filesMockedOverHook = {};
        // The ones of them that the hook mocked again in the same test file.
        WTF::HashMap<String, unsigned> filesMockedAgainByHook = {};

        struct Matches {
            String key;
            JSC::JSString* path { nullptr };
            JSC::MarkedArgumentBuffer callbacks;
            size_t next { 0 };
            bool isForLoadedModule { false };
        };

        JSC::JSValue run(JSC::JSGlobalObject* globalObject, const String& key, Matches& matches);
        // Calls callbacks while `answer` is null or undefined. Returns an object, a pending or rejected promise, or empty if all declined.
        static JSC::JSValue ask(JSC::JSGlobalObject* globalObject, Matches& matches, JSC::JSValue answer);

        bool hasVirtualModules() const { return virtualModules != nullptr; }

        void addModuleMock(JSC::VM& vm, const String& path, JSC::JSObject* mock);
        void willStoreInRequireCache(const String& key);
        void evictOnceLoaded(const String& key)
        {
            filesRegisteredOverMocks.remove(key);
            modulesToEvictOnceLoaded.add(key);
        }

        std::optional<String> resolveVirtualModule(const String& path, const String& from);

        void clearKeepingBodyMocks()
        {
            Base::clear();
            virtualModules = nullptr;
            mustDoExpensiveRelativeLookup = false;
            displacedPreloadModuleMocks.clear();
            builtinNamesStoredOverMocks.clear();
            runningModuleMocks.clear();
            waitingModuleMocks.clear();
            moduleMocksWithTurn.clear();
            hasFileThatWaitsForFactory = false;
            loadsThatWaitForModuleOfMock.clear();
            modulesGivenTimeToRequestImports.clear();
            loadRoots.clear();
            loadRootsDuringFactories.clear();
            loadRootFetches.clear();
            latestLoadOfRoot.clear();
            moduleMocksBeingLoaded.clear();
            loadedByImportActual.clear();
            filesWithEarlierOriginal.clear();
            filesWithRestoredOriginal.clear();
            filesMockedOverHook.clear();
            filesMockedAgainByHook.clear();
#if ENABLE(AOT)
            pendingCompiledMocks.clear();
            compiledMocksOverPatches.clear();
            compiledMockFactories.clear();
            patchesOfRequiredMocks.clear();
            latestCompiledFactoryCalls.clear();
            stashedFactoryCount = 0;
            waitingMockFetches.clear();
            fetchesBlockedOnFactories.clear();
            compiledImportersLinkedBeforeMocks.clear();
            mocksOutsideRegistry.clear();
            filesMockedOutsideRegistry.clearAll();
#endif
        }

        void clear()
        {
            clearKeepingBodyMocks();
#if ENABLE(AOT)
            bodyMocks.clear();
            bodyMocksByFile.clear();
            bodyMocksByImporter.clear();
            forgottenBodyMockCount = 0;
            ++bodyMockEpoch;
            modulesWithBodyMocks.clear();
            mocksLeftInPlace.clear();
#endif
        }

#if ENABLE(AOT)
        // By module. Each factory runs when a load reaches its module.
        WTF::Vector<std::pair<uint32_t, JSC::Strong<JSC::JSObject>>> pendingCompiledMocks;
        // By package that the mock of a preload has patched. Each factory runs in front of the load that reaches its package.
        WTF::Vector<std::pair<uint32_t, JSC::Strong<JSC::JSObject>>> compiledMocksOverPatches;
        // The pending calls of those factories. Loads that reach the module wait for them.
        struct CompiledMockFactory {
            uint32_t module;
            bool isWaitedFor;
            JSC::Strong<JSC::JSObject> mock;
            // Settles after the factory, or once the mock has ended and another load requests the module.
            JSC::Strong<JSC::JSPromise> patched;
            // By the fetch of the mocked file itself, not of an importer, which belongs to another load.
            bool isAwaitedByOwnFetch { false };
            bool wasStartedByRequire { false };
            // In `bun test` the load that such a require() left continues, and fails with the factory.
            bool isAwaitedByDetachedLoad { false };
            // An earlier factory call for the module was pending: in `bun test` its fetch is in flight, and nothing takes the promise of this call.
            bool joinedFetchInFlight { false };
            bool joinedFetchWhenCalled { false };
            // By an import() of the module itself. Loads that reach it from another module resume once the mock has ended.
            bool isAwaitedByImporter { false };
            // Identifies this call of the factory.
            uint64_t call { 0 };
            WTF::Vector<uint32_t, 1> modulesRequestedByWaiters;
            WTF::Vector<JSC::Strong<JSC::JSObject>, 1> waitingFactories;
        };
        WTF::Vector<CompiledMockFactory> compiledMockFactories;
        struct PatchOfRequiredMock {
            uint32_t module;
            JSC::Strong<JSC::JSObject> mock;
            JSC::Strong<JSC::JSPromise> patched;
        };
        WTF::Vector<PatchOfRequiredMock> patchesOfRequiredMocks;
        // By specifier. Bun.plugin.clearAll() removed the mock, and the evaluated file that it patched keeps its exports.
        VirtualModuleMap mocksLeftInPlace;
        size_t stashedFactoryCount { 0 };
        // The fetches of compiled files (by key) that wait for the turn of a mock below them. rankWaitingModuleMocks() treats their loader entries as the mock.
        WTF::Vector<std::pair<String, JSC::Strong<JSC::JSObject>>> waitingMockFetches;
        // The fetches of compiled files (by record key) that wait for a factory below them. See rankWaitingModuleMocks().
        WTF::Vector<String, 1> fetchesBlockedOnFactories;
        // An unevaluated compiled importer that the loader had linked to the evaluated module before it was mocked. It keeps that module until a reset
        // reloads it, and then gets the mock.
        struct CompiledImporterLinkedBeforeMock {
            WTF::String mocked;
            WTF::String importer;
        };
        WTF::Vector<CompiledImporterLinkedBeforeMock> compiledImportersLinkedBeforeMocks;
        // The specifiers of the mocks that may not be in the registry, by the file that they name.
        WTF::HashMap<uint32_t, WTF::Vector<WTF::String, 1>, WTF::IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> mocksOutsideRegistry;
        WTF::BitVector filesMockedOutsideRegistry;
        uint64_t compiledFactoryCallCount { 0 };
        // By module, whether or not the call is still in the list above.
        WTF::Vector<std::pair<uint32_t, uint64_t>> latestCompiledFactoryCalls;
        // The mock.module(), vi.mock() and similar calls made by the bodies of compiled modules other than test files. `bun test` evaluates such a
        // module again for the next test file that imports it, also after Bun.plugin.clearAll(). A compiled body runs once, so its calls are replayed.
        struct BodyMock {
            WTF::String file;
            uint32_t module;
            uint8_t function;
            // The test file has ended, and no load has reached the module since.
            bool waits { false };
            // The body of the file made the call, not a function of the file that another body called.
            bool isFromOwnBody { false };
            WTF::Vector<JSC::Strong<JSC::Unknown>, 2> arguments;
            // The other modules whose bodies were running. `bun test` evaluates those again that import the file statically.
            WTF::Vector<uint32_t, 4> importers;
            // The rest, and those that waited at a top-level import(), are evaluated again only if they installed a mock themselves.
            WTF::Vector<uint32_t, 2> importersByCall;
            // The call threw. Unless the body caught it, later imports of the body's module fail with the same error.
            bool threw { false };
            // What the call, or its newest replay, made.
            JSC::Strong<JSC::JSObject> mock {};

            bool isForgotten() const { return file.isNull(); }
        };
        WTF::Vector<BodyMock> bodyMocks;
        using BodyMockIndices = WTF::Vector<size_t, 2>;
        WTF::HashMap<WTF::String, BodyMockIndices> bodyMocksByFile;
        WTF::HashMap<uint32_t, BodyMockIndices, WTF::DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> bodyMocksByImporter;
        size_t forgottenBodyMockCount { 0 };
        // Changes when the numbers of bodyMocks do.
        uint64_t bodyMockEpoch { 0 };
        size_t addBodyMock(BodyMock&&);
        void forgetBodyMock(size_t index);
        void indexBodyMock(size_t index);
        void removeForgottenBodyMocks();
        // Before Bun.plugin.clearAll(). A mock that was loaded stays in place, so the calls of its file are not replayed. They are whole or not at all.
        void forgetBodyMocksOfFilesWithLoadedMock();
        // The call being replayed, until it has made its mock.
        std::optional<size_t> replayedBodyMock;
        // Each `module` of them, and how many of them have it.
        WTF::HashMap<uint32_t, size_t, WTF::DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> modulesWithBodyMocks;
        // During a replay: the file whose body made the call, and the frame of the call.
        WTF::String replayingFile;
        const void* replayFrame { nullptr };
        const WTF::String& replayedMockCaller(const void* frame)
        {
            if (replayingFile.isNull())
                return WTF::nullString();
            if (!replayFrame)
                replayFrame = frame;
            return replayFrame == frame ? replayingFile : WTF::nullString();
        }
#endif
    };

    class OnResolve final : public Base {

    public:
        OnResolve()
            : Base()
        {
        }

        // Mirrors `ResolveMode` in VirtualMachine.rs.
        enum class Asker : uint8_t { Import,
            Require,
            RequireResolve,
            ImportResolve };
        JSC::EncodedJSValue run(JSC::JSGlobalObject* globalObject, const BunString* namespaceString, const BunString* path, const BunString* importer, const BunString* importerNamespace, const BunString* resolveDir, Asker);

        // Set by import() and consumed by the loader's resolve hook.
        bool isResolvingImportCall { false };
        // Cleared while a callback runs: anything the callback resolves is a separate request.
        bool isResolvingImportStatement { false };

        bool isAskedAboutBuiltins() const { return namespaces.contains("node"_s) || namespaces.contains("bun"_s); }
        // Only while isAskedAboutBuiltins().
        void didResolve(Zig::GlobalObject*, const String& importer, const String& key);
        // A callback answers `key` for a builtin. True if `importer` gets the builtin all the same.
        bool givesWayToBuiltin(Zig::GlobalObject*, const String& key, const String& importer, bool isAskedByAlias, Asker);
        bool isReplacement(const String& key) const;
        // False if that was known.
        bool didFailToRequireAsyncReplacement(const String& key);

        void clear()
        {
            Base::clear();
            m_modulesLoadedBy.clear();
            m_replacements.clear();
        }

    private:
        struct Replacement {
            // The module itself and what it has loaded, directly or not.
            WTF::HashSet<String> ownModules;
            bool isAsync { false };
        };
        void addWithWhatItLoads(Replacement&, const String& name) const;

        WTF::HashMap<String, WTF::HashSet<String>> m_modulesLoadedBy;
        WTF::HashMap<String, Replacement> m_replacements;
    };
};

// Leaves out the frames that only tell Bun who is calling.
JSC::JSValue asyncContextOfImport(JSC::JSGlobalObject*, JSC::JSValue asyncContext);
void didSettleFetchThatMayBeOutdated(JSC::JSGlobalObject*, JSC::JSModuleLoader*, const JSC::Identifier& key, uint32_t askedAt, JSC::JSValue registeredSource);

} // namespace Zig

namespace JSC {
class JSModuleNamespaceObject;
class JSSourceCode;
}

namespace Bun {
JSC::JSValue runVirtualModule(Zig::GlobalObject*, const BunString* specifier, bool& wasModuleMock, Zig::BunPlugin::OnLoad::Matches& onLoad);
JSC::JSValue findModuleMock(Zig::GlobalObject*, const BunString* specifier);
bool isKeyOfModuleMock(Zig::GlobalObject*, JSC::JSMap* requireMap, const String& key);
// What require() gave for the file before it was mocked, if anything.
JSC::JSValue requiredExportsBehindModuleMock(Zig::GlobalObject*, const String& key);
// Returns null if the factory has settled or the generated ES module will call it (never when `synchronous`), else a promise for that.
JSC::JSPromise* runModuleMock(Zig::GlobalObject*, JSC::JSObject* moduleMock, const String& key, bool synchronous);
// False if the mock was replaced or removed before its factory was called.
bool isModuleMockInUse(Zig::GlobalObject*, JSC::JSObject* moduleMock);
// The exports, or a JSCommonJSModule that has them as `module.exports`. Null until the factory settles.
JSC::JSObject* resultOfModuleMock(JSC::JSObject* moduleMock);
// The factory is an async function that is running, or that nothing has called. require() can't wait for it, and calling it
// from there would make the test file the file of a running factory, whose own import of the module gets the original.
bool hasModuleMockUnsettledAsyncFactory(JSC::JSObject* moduleMock);
// Whether require() gets a mock for the Node.js module `key` that is newer than what require.cache holds under `name`.
bool isStoredBelowModuleMock(Zig::GlobalObject*, const String& name, const String& key);
// Nothing has called it, and no import is loading the original, which a require() would disturb.
bool canRequireOriginalOfModuleMock(Zig::GlobalObject*, JSC::JSObject* moduleMock);
bool hasSynchronousMockFactory(Zig::GlobalObject*, const String& path, bool isOriginalSynchronous);
bool isModuleMockWithoutFactory(Zig::GlobalObject*, const String& path);
bool isRequiringModuleMock(Zig::GlobalObject*, const String& path);
#if ENABLE(AOT)
bool hasRegisteredModuleMock(Zig::GlobalObject*, const String& path);
bool hasMockOverFileOfPreload(Zig::GlobalObject*, const String& path);
bool canRequireMockOriginalAt(Zig::GlobalObject*, const String& path);
// In `bun test` the require map holds a restored preload mock, which is dropped with the key.
void didDeleteModuleMockKey(Zig::GlobalObject*, const String& key);
void willDeleteEntryOfModuleMock(Zig::GlobalObject*, const String& key);
#endif
// What jest.requireActual() returns for the mocked module.
JSC::JSValue requireOriginalOfModuleMock(Zig::GlobalObject*, JSC::JSObject* moduleMock);
// "node:fs" for "node:fs?actual", the key of the original of a mocked builtin.
std::optional<ASCIILiteral> builtinModuleOfOriginalKey(const String& key);
JSC::JSSourceCode* sourceCodeOfModuleMock(Zig::GlobalObject*, JSC::JSObject* moduleMock, const String& key, const String& typeAttribute);
// Whether sourceCodeOfModuleMock() generated module `key`. Its import specifiers are NUL-prefixed registry keys.
bool moduleMockImportsByKey(Zig::GlobalObject*, const String& key);
// For a private copy that is still loading when its factory has settled: what is on a cycle with it is copied too, or it would run the module that was copied ahead of itself.
String keyOfImportOfCopy(Zig::GlobalObject*, const String& key, const String& importer);
// Redirects what a running factory imports: the mocked module to its original, and a module that waits for the mock to a private copy, or if it's a mock, to a module that doesn't wait.
String keyOfImportWhileModuleMocksRun(Zig::GlobalObject*, const String& key, const String& importer, bool isESM);
String packageImportKey(Zig::GlobalObject*, const String& key, const String& importer, bool isESM);
bool isModuleMockWaitingForFactory(Zig::GlobalObject*, const String& key);
JSC::JSObject* objectHoldingExportOfModuleMock(JSC::JSGlobalObject*, JSC::JSModuleNamespaceObject*, const JSC::Identifier& name);
#if ENABLE(AOT)
// The same for the namespace object of a compiled module. Null for any other object.
JSC::JSObject* compiledMockExportHolder(JSC::JSGlobalObject*, JSC::JSObject* moduleNamespace, const JSC::Identifier& name);
#endif
// Flushes modulesToEvictOnceLoaded after a synchronous load. Does nothing inside an outer synchronous load.
enum class LoadThatEnded : bool { WasSynchronous,
    WasAwaited };
void evictModulesThatHaveLoaded(Zig::GlobalObject*, LoadThatEnded = LoadThatEnded::WasSynchronous);
void willLoadSynchronously(Zig::GlobalObject*);
void didFailSynchronousLoad(Zig::GlobalObject*, const String& root);
void addLoadRoot(Zig::GlobalObject*, const String& key);
void didStartLoadOfRoot(Zig::GlobalObject*, const String& key, JSC::JSPromise* load);
void evictModuleThatNothingFetches(Zig::GlobalObject*, const JSC::Identifier& key);
// The generated ES module makes it without waiting, so a synchronous load can use that module too.
bool isModuleMockMadeFromImportAlone(JSC::JSObject* moduleMock);
bool isFetchedByRunningModuleMock(Zig::GlobalObject*, const String& key);
// It belongs to the test file that runs it, which may not be the one that fetched it.
void willRunImportedModule(Zig::GlobalObject*, const String& key);
JSC::Structure* createModuleMockStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype);
}
