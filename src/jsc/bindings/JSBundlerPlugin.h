#pragma once

#include "bun-native-bundler-plugin-api/bundler_plugin.h"
#include "root.h"
#include "headers-handwritten.h"
#include "BunString.h"
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/YarrInterpreter.h>
#include "napi_external.h"
#include <JavaScriptCore/Yarr.h>
#include <wtf/BumpPointerAllocator.h>
#include "WriteBarrierList.h"
#include <wtf/HashMap.h>
#include <wtf/Lock.h>

typedef void (*JSBundlerPluginAddErrorCallback)(void*, void*, JSC::EncodedJSValue, uint8_t);
typedef void (*JSBundlerPluginOnLoadAsyncCallback)(void*, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue);
typedef void (*JSBundlerPluginOnResolveAsyncCallback)(void*, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue);
typedef void (*JSBundlerPluginNativeOnBeforeParseCallback)(const OnBeforeParseArguments*, OnBeforeParseResult*);

namespace Bun {

using namespace JSC;

class BundlerPlugin final {
public:
    /// In native plugins, the regular expression could be called concurrently on multiple threads.
    /// Therefore, we need a mutex to synchronize access.
    /// Compiles the bytecode itself because Yarr::RegularExpression asserts that the flags are a subset of i, m and v.
    class FilterRegExp {
    public:
        String m_pattern;
        // The bytecode points to its allocator, so the allocator can't move when a Vector grows.
        std::unique_ptr<WTF::BumpPointerAllocator> m_allocator;
        std::unique_ptr<Yarr::BytecodePattern> m_bytecode;
        WTF::Lock lock {};

        FilterRegExp(FilterRegExp&& other)
            : m_pattern(WTF::move(other.m_pattern))
            , m_allocator(WTF::move(other.m_allocator))
            , m_bytecode(WTF::move(other.m_bytecode))
        {
        }

        FilterRegExp(const String& pattern, OptionSet<Yarr::Flags> flags)
            // Bundler threads read the pattern. A script's string can be an addon's external string or a slice of a longer one.
            : m_pattern(copyCharacters(pattern))
            , m_allocator(WTF::makeUnique<WTF::BumpPointerAllocator>())
        {
            Yarr::ErrorCode errorCode = Yarr::ErrorCode::NoError;
            Yarr::YarrPattern yarrPattern(m_pattern, flags, errorCode);
            if (Yarr::hasError(errorCode))
                return;
            m_bytecode = Yarr::byteCompile(yarrPattern, m_allocator.get(), errorCode);
        }

        bool match(JSC::VM& vm, const String& path);
    };

    class NamespaceList {
    public:
        Vector<FilterRegExp> fileNamespace = {};
        Vector<String> namespaces = {};
        Vector<Vector<FilterRegExp>> groups = {};
        // onResolve only: the filters registered without a namespace. They match an importer in any namespace.
        Vector<FilterRegExp> anyNamespace = {};
        BunPluginTarget target { BunPluginTargetBun };

        Vector<FilterRegExp>* group(const String& namespaceStr, unsigned& index)
        {
            if (namespaceStr.isEmpty()) {
                index = std::numeric_limits<unsigned>::max();
                return &fileNamespace;
            }

            size_t length = namespaces.size();
            for (size_t i = 0; i < length; i++) {
                if (namespaces[i] == namespaceStr) {
                    index = i;
                    return &groups[i];
                }
            }

            return nullptr;
        }

        void append(JSC::VM& vm, JSC::RegExp* filter, String& namespaceString, unsigned& index);
        void appendAnyNamespace(JSC::RegExp* filter);
    };

    struct NativePluginCallback {
        JSBundlerPluginNativeOnBeforeParseCallback callback;
        Bun::NapiExternal* external;
        /// This refers to the string exported in the native plugin under
        /// the symbol BUN_PLUGIN_NAME
        ///
        /// Right now we do not close NAPI modules opened with dlopen and
        /// so we do not worry about lifetimes right now.
        const char* name;
    };

    class NativePluginList {
    public:
        using PerNamespaceCallbackList = Vector<NativePluginCallback>;

        Vector<FilterRegExp> fileNamespace = {};
        Vector<String> namespaces = {};
        Vector<Vector<FilterRegExp>> groups = {};
        BunPluginTarget target { BunPluginTargetBun };

        PerNamespaceCallbackList fileCallbacks = {};
        Vector<PerNamespaceCallbackList> namespaceCallbacks = {};

        int call(JSC::VM& vm, BundlerPlugin* plugin, int* shouldContinue, void* bunContextPtr, const BunString* namespaceStr, const BunString* pathString, OnBeforeParseArguments* onBeforeParseArgs, OnBeforeParseResult* onBeforeParseResult);
        void append(JSC::VM& vm, JSC::RegExp* filter, String& namespaceString, JSBundlerPluginNativeOnBeforeParseCallback callback, const char* name, NapiExternal* external);

        Vector<FilterRegExp>* group(const String& namespaceStr, unsigned& index)
        {
            if (namespaceStr.isEmpty()) {
                index = std::numeric_limits<unsigned>::max();
                return &fileNamespace;
            }

            size_t length = namespaces.size();
            for (size_t i = 0; i < length; i++) {
                if (namespaces[i] == namespaceStr) {
                    index = i;
                    return &groups[i];
                }
            }

            return nullptr;
        }
    };

public:
    bool anyLoadMatchesCrossThread(JSC::VM&, Bun::OwnedString* namespaceStr, Bun::OwnedString* path);
    // `importerNamespace` is empty for "file".
    bool anyResolveMatchesCrossThread(JSC::VM&, StringView importerNamespace, Bun::OwnedString* path);

    // The onResolve / onLoad requests this plugin chain currently holds (handed over by the bundle thread,
    // not yet answered). A request has exactly one answer, produced on this (the JS) thread: by the plugin
    // (onResolveAsync / onLoadAsync / addError — whichever comes first; anything later for the same request
    // is dropped), or, once the VM that runs the plugins is shutting down, by tombstone(). See lockRequests() for other Threads.
    enum class RequestKind : uint8_t { Resolve = 0,
        Load = 1 };
    struct Request {
        void* context { nullptr };
        RequestKind kind { RequestKind::Resolve };
    };
    // A counter: a later request can get the address of an answered one.
    using RequestID = uint64_t;
    // Only the plugin's thread changes `held`, under this lock. Other Threads keep it for as long as they use a request.
    void lockRequests() WTF_IGNORES_THREAD_SAFETY_ANALYSIS
    {
        if (JSC::threadsEnabled()) [[unlikely]]
            heldLock.lock();
    }
    void unlockRequests() WTF_IGNORES_THREAD_SAFETY_ANALYSIS
    {
        if (JSC::threadsEnabled()) [[unlikely]]
            heldLock.unlock();
    }
    RequestID holdRequest(RequestKind kind, void* context)
    {
        lockRequests();
        held.add(++lastRequestID, Request { context, kind });
        unlockRequests();
        return lastRequestID;
    }
    void* heldRequest(RequestKind kind, RequestID id) const
    {
        auto it = held.find(id);
        return it != held.end() && it->value.kind == kind ? it->value.context : nullptr;
    }
    // The request was still held (and no longer is): the caller produces its answer.
    std::optional<Request> takeRequest(RequestID id)
    {
        lockRequests();
        auto request = held.takeOptional(id);
        unlockRequests();
        return request;
    }
    void* takeRequest(RequestKind kind, RequestID id)
    {
        void* context = heldRequest(kind, id);
        if (context)
            takeRequest(id);
        return context;
    }
    // From here the plugin object answers nothing itself: what it still holds is answered as cancelled now,
    // and whatever its JS side delivers later is dropped.
    void tombstone();

    BundlerPlugin(BunPluginTarget target, JSBundlerPluginAddErrorCallback addError, JSBundlerPluginOnLoadAsyncCallback onLoadAsync, JSBundlerPluginOnResolveAsyncCallback onResolveAsync)
        : addError(addError)
        , onLoadAsync(onLoadAsync)
        , onResolveAsync(onResolveAsync)
    {
        this->target = target;
    }

    NamespaceList onLoad = {};
    NamespaceList onResolve = {};
    NativePluginList onBeforeParse = {};
    BunPluginTarget target { BunPluginTargetBrowser };

    WriteBarrierList<JSC::JSPromise> deferredPromises = {};
    // The raw `NapiExternal*` stored in `NativePluginCallback` is dereferenced
    // off the JS thread; this list keeps those cells alive for GC.
    WriteBarrierList<NapiExternal> onBeforeParseExternals = {};

    JSBundlerPluginAddErrorCallback addError;
    JSBundlerPluginOnLoadAsyncCallback onLoadAsync;
    JSBundlerPluginOnResolveAsyncCallback onResolveAsync;
    bool tombstoned { false };
    // Set on the JS thread before a bundle pass. After that, other threads read the filter lists without a lock.
    bool filtersFrozen { false };

private:
    WTF::Lock heldLock;
    WTF::HashMap<RequestID, Request> held;
    RequestID lastRequestID { 0 };
};

} // namespace Zig
