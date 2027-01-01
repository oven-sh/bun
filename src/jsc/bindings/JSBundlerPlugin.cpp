#include "JSBundlerPlugin.h"

#include "BunProcess.h"
#include "../../../packages/bun-native-bundler-plugin-api/bundler_plugin.h"
#include "JavaScriptCore/CallData.h"
#include "headers-handwritten.h"
#include "SharedNative.h"
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSTypeInfo.h>
#include <JavaScriptCore/Structure.h>
#include "helpers.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JavaScript.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSObjectInlines.h>
#include <wtf/text/WTFString.h>
#include <JavaScriptCore/JSCInlines.h>
#include "JSFFIFunction.h"

#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/JSPromise.h>
#include "BunClientData.h"
#include "ModuleLoader.h"
#include <JavaScriptCore/YarrInterpreter.h>
#include <JavaScriptCore/LazyProperty.h>
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <JavaScriptCore/YarrMatchingContextHolder.h>
#include "ErrorCode.h"
#include "napi_external.h"
#include "WebCoreJSBuiltins.h"

#include <JavaScriptCore/JSPromise.h>

#if OS(WINDOWS)
#include <windows.h>
#else
#include <dlfcn.h>
#endif

namespace Bun {

extern "C" void CrashHandler__setInsideNativePlugin(const char* plugin_name);
extern "C" int OnBeforeParsePlugin__isDone(void* context);
extern "C" void OnBeforeParseResult__reset(OnBeforeParseResult* result);

/// These are native callbacks to be run after their associated JS version is run
extern "C" void JSBundlerPlugin__addError(void*, void*, JSC::EncodedJSValue, uint8_t);
extern "C" void JSBundlerPlugin__onLoadAsync(void*, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue);
extern "C" void JSBundlerPlugin__onResolveAsync(void*, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue);
extern "C" JSC::EncodedJSValue JSBundlerPlugin__onDefer(void*, JSC::JSGlobalObject*);

JSC_DECLARE_HOST_FUNCTION(jsBundlerPluginFunction_addFilter);
JSC_DECLARE_HOST_FUNCTION(jsBundlerPluginFunction_addError);
JSC_DECLARE_HOST_FUNCTION(jsBundlerPluginFunction_onLoadAsync);
JSC_DECLARE_HOST_FUNCTION(jsBundlerPluginFunction_onResolveAsync);
JSC_DECLARE_HOST_FUNCTION(jsBundlerPluginFunction_onBeforeParse);
JSC_DECLARE_HOST_FUNCTION(jsBundlerPluginFunction_generateDeferPromise);

void BundlerPlugin::NamespaceList::append(JSC::VM& vm, JSC::RegExp* filter, String& namespaceString, unsigned& index)
{
    auto* nsGroup = group(namespaceString, index);

    if (nsGroup == nullptr) {
        // Bundler threads read the list, so it has its own characters, like the pattern of a FilterRegExp.
        namespaces.append(copyCharacters(namespaceString));
        groups.append(Vector<FilterRegExp> {});
        nsGroup = &groups.last();
        index = namespaces.size() - 1;
    }

    auto pattern = filter->pattern();
    auto filter_regexp = FilterRegExp(pattern, filter->flags());
    nsGroup->append(WTF::move(filter_regexp));
}

void BundlerPlugin::NamespaceList::appendAnyNamespace(JSC::RegExp* filter)
{
    anyNamespace.append(FilterRegExp(filter->pattern(), filter->flags()));
}

static bool anyFilterMatches(JSC::VM& vm, Vector<BundlerPlugin::FilterRegExp>& filters, const String& path)
{
    for (auto& filter : filters) {
        if (filter.match(vm, path)) {
            return true;
        }
    }

    return false;
}

bool BundlerPlugin::anyLoadMatchesCrossThread(JSC::VM& vm, Bun::OwnedString* namespaceStr, Bun::OwnedString* path)
{
    auto namespaceString = namespaceStr ? namespaceStr->transferToWTFString() : String();
    auto pathString = path->transferToWTFString();

    unsigned index = 0;
    auto* group = this->onLoad.group(namespaceString, index);
    return group != nullptr && anyFilterMatches(vm, *group, pathString);
}

bool BundlerPlugin::anyResolveMatchesCrossThread(JSC::VM& vm, StringView importerNamespace, Bun::OwnedString* path)
{
    auto pathString = path->transferToWTFString();
    auto& list = this->onResolve;

    Vector<FilterRegExp>* group = &list.fileNamespace;
    if (!importerNamespace.isEmpty()) {
        size_t index = list.namespaces.findIf([&](const String& registered) { return StringView(registered) == importerNamespace; });
        group = index == notFound ? nullptr : &list.groups[index];
    }

    if (group != nullptr && anyFilterMatches(vm, *group, pathString))
        return true;
    return anyFilterMatches(vm, list.anyNamespace, pathString);
}

static const HashTableValue JSBundlerPluginHashTable[] = {
    { "addFilter"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBundlerPluginFunction_addFilter, 3 } },
    { "addError"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBundlerPluginFunction_addError, 2 } },
    { "onLoadAsync"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBundlerPluginFunction_onLoadAsync, 4 } },
    { "onResolveAsync"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBundlerPluginFunction_onResolveAsync, 4 } },
    { "onBeforeParse"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBundlerPluginFunction_onBeforeParse, 4 } },
    { "generateDeferPromise"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBundlerPluginFunction_generateDeferPromise, 0 } },
};

class JSBundlerPlugin final : public JSC::JSDestructibleObject {
public:
    using Base = JSC::JSDestructibleObject;
    static JSBundlerPlugin* create(JSC::VM& vm,
        JSC::JSGlobalObject* globalObject,
        JSC::Structure* structure,
        BunPluginTarget target,
        JSBundlerPluginAddErrorCallback addError = JSBundlerPlugin__addError,
        JSBundlerPluginOnLoadAsyncCallback onLoadAsync = JSBundlerPlugin__onLoadAsync,
        JSBundlerPluginOnResolveAsyncCallback onResolveAsync = JSBundlerPlugin__onResolveAsync)
    {
        JSBundlerPlugin* ptr = new (NotNull, JSC::allocateCell<JSBundlerPlugin>(vm)) JSBundlerPlugin(vm, globalObject, structure, target,
            addError,
            onLoadAsync,
            onResolveAsync);
        ptr->finishCreation(vm);
        return ptr;
    }

    DECLARE_INFO;
    template<typename, SubspaceAccess mode> static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<JSBundlerPlugin, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForBundlerPlugin, m_subspaceForBundlerPlugin));
    }

    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype)
    {
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::ObjectType, StructureFlags), info());
    }

    DECLARE_VISIT_CHILDREN;
    DECLARE_VISIT_OUTPUT_CONSTRAINTS;

    template<typename Visitor> void visitAdditionalChildrenInGCThread(Visitor&);

    Bun::BundlerPlugin plugin;
    /// These are defined in BundlerPlugin.ts
    JSC::LazyProperty<JSBundlerPlugin, JSC::JSFunction> onLoadFunction;
    JSC::LazyProperty<JSBundlerPlugin, JSC::JSFunction> onResolveFunction;
    JSC::LazyProperty<JSBundlerPlugin, JSC::JSFunction> setupFunction;

    JSC::JSGlobalObject* m_globalObject;

    static void destroy(JSC::JSCell* cell)
    {
        JSBundlerPlugin* thisObject = static_cast<JSBundlerPlugin*>(cell);
        thisObject->~JSBundlerPlugin();
    }

private:
    JSBundlerPlugin(JSC::VM& vm, JSC::JSGlobalObject* global, JSC::Structure* structure, BunPluginTarget target,
        JSBundlerPluginAddErrorCallback addError, JSBundlerPluginOnLoadAsyncCallback onLoadAsync, JSBundlerPluginOnResolveAsyncCallback onResolveAsync)
        : Base(vm, structure)
        , plugin(BundlerPlugin(target, addError, onLoadAsync, onResolveAsync))
        , m_globalObject(global)
    {
    }

    ~JSBundlerPlugin() = default;
    void finishCreation(JSC::VM&);
};

template<typename Visitor>
void JSBundlerPlugin::visitAdditionalChildrenInGCThread(Visitor& visitor)
{
    this->onLoadFunction.visit(visitor);
    this->onResolveFunction.visit(visitor);
    this->setupFunction.visit(visitor);
    this->plugin.deferredPromises.visit(this, visitor);
    this->plugin.onBeforeParseExternals.visit(this, visitor);
}

template<typename Visitor>
void JSBundlerPlugin::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSBundlerPlugin* thisObject = uncheckedDowncast<JSBundlerPlugin>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    thisObject->visitAdditionalChildrenInGCThread(visitor);
}
DEFINE_VISIT_CHILDREN(JSBundlerPlugin);
DEFINE_VISIT_ADDITIONAL_CHILDREN_IN_GC_THREAD(JSBundlerPlugin);

template<typename Visitor>
void JSBundlerPlugin::visitOutputConstraintsImpl(JSCell* cell, Visitor& visitor)
{
    JSBundlerPlugin* thisObject = uncheckedDowncast<JSBundlerPlugin>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    thisObject->visitAdditionalChildrenInGCThread(visitor);
}
DEFINE_VISIT_OUTPUT_CONSTRAINTS(JSBundlerPlugin);

const JSC::ClassInfo JSBundlerPlugin::s_info = { "BundlerPlugin"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSBundlerPlugin) };

// Throws and returns nullptr if `this` isn't a JSBundlerPlugin. JS can get this cell from bun:jsc's getProtectedObjects().
static JSBundlerPlugin* pluginReceiver(JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame)
{
    auto* thisObject = dynamicDowncast<JSBundlerPlugin>(callFrame->thisValue());
    if (!thisObject) [[unlikely]]
        Bun::throwInvalidThisCallError(globalObject, callFrame, "BundlerPlugin"_s);
    return thisObject;
}

// 0, which no request has, if the first argument isn't an integer.
static BundlerPlugin::RequestID pluginRequestID(JSC::CallFrame* callFrame)
{
    JSC::JSValue id = callFrame->argument(0);
    return id.isAnyInt() ? id.asAnyInt() : 0;
}

/// `BundlerPlugin.prototype.addFilter(filter: RegExp, namespace: string | undefined, isOnLoad: 0 | 1): void`
/// An onResolve filter with the namespace `undefined` matches an importer in any namespace.
JSC_DEFINE_HOST_FUNCTION(jsBundlerPluginFunction_addFilter, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSBundlerPlugin* thisObject = pluginReceiver(globalObject, callFrame);
    if (!thisObject || throwIfOfAnotherThread(globalObject, thisObject)) [[unlikely]]
        return {};

    if (thisObject->plugin.tombstoned) {
        return JSC::JSValue::encode(JSC::jsUndefined());
    }

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* regExp = dynamicDowncast<JSC::RegExpObject>(callFrame->argument(0));
    if (!regExp) [[unlikely]] {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Expected filter (1st argument) to be a RegExp"_s);
        return {};
    }
    JSC::JSValue namespaceValue = callFrame->argument(1);
    WTF::String namespaceStr = namespaceValue.isUndefined() ? String() : namespaceValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (namespaceStr == "file"_s) {
        namespaceStr = String();
    }

    uint32_t isOnLoad = callFrame->argument(2).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // Check after the last conversion that can run user code, so nothing runs between the check and the append.
    if (thisObject->plugin.filtersFrozen) [[unlikely]]
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_STATE, "addFilter() called after the build started"_s);

    unsigned index = 0;
    if (isOnLoad) {
        thisObject->plugin.onLoad.append(vm, regExp->regExp(), namespaceStr, index);
    } else if (namespaceValue.isUndefined()) {
        thisObject->plugin.onResolve.appendAnyNamespace(regExp->regExp());
    } else {
        thisObject->plugin.onResolve.append(vm, regExp->regExp(), namespaceStr, index);
    }

    return JSC::JSValue::encode(JSC::jsUndefined());
}

void BundlerPlugin::NativePluginList::append(JSC::VM& vm, JSC::RegExp* filter, String& namespaceString, JSBundlerPluginNativeOnBeforeParseCallback callback, const char* name, NapiExternal* external)
{
    unsigned index = 0;

    {
        auto* nsGroup = group(namespaceString, index);

        if (nsGroup == nullptr) {
            namespaces.append(copyCharacters(namespaceString));
            groups.append(Vector<FilterRegExp> {});
            nsGroup = &groups.last();
            index = namespaces.size() - 1;
        }

        auto pattern = filter->pattern();
        auto filter_regexp = FilterRegExp(pattern, filter->flags());
        nsGroup->append(WTF::move(filter_regexp));
    }

    if (index == std::numeric_limits<unsigned>::max()) {
        this->fileCallbacks.append(NativePluginCallback {
            callback,
            external,
            name,
        });
    } else {
        if (this->namespaceCallbacks.size() <= index) {
            this->namespaceCallbacks.grow(index + 1);
        }
        this->namespaceCallbacks[index].append(NativePluginCallback { callback, external, name });
    }
}

bool BundlerPlugin::FilterRegExp::match(JSC::VM& vm, const String& path)
{
    if (!m_bytecode || path.isNull())
        return false;
    if (m_pattern == ".*"_s)
        return true;
    WTF::Locker locker { lock };
    Yarr::MatchingContextHolder regExpContext(vm, nullptr, Yarr::MatchFrom::CompilerThread);
    Vector<unsigned, 32> offsets;
    offsets.grow(m_bytecode->m_offsetsSize);
    for (unsigned i = 0; i < m_bytecode->m_body->m_numSubpatterns + 1; ++i)
        offsets[i * 2] = Yarr::offsetNoMatch;
    return Yarr::interpret(m_bytecode.get(), path, 0, offsets.mutableSpan().data()) != Yarr::offsetNoMatch;
}

int BundlerPlugin::NativePluginList::call(JSC::VM& vm, BundlerPlugin* plugin, int* shouldContinue, void* bunContextPtr, const BunString* namespaceStr, const BunString* pathString, OnBeforeParseArguments* onBeforeParseArgs, OnBeforeParseResult* onBeforeParseResult)
{
    unsigned index = 0;
    auto* groupPtr = this->group(namespaceStr->toWTFString(BunString::ZeroCopy), index);
    if (groupPtr == nullptr) {
        return -1;
    }
    auto& filters = *groupPtr;

    const auto& callbacks = index == std::numeric_limits<unsigned>::max() ? this->fileCallbacks : this->namespaceCallbacks[index];
    ASSERT_WITH_MESSAGE(callbacks.size() == filters.size(), "Number of callbacks and filters must match");
    if (callbacks.isEmpty()) {
        return -1;
    }

    int count = 0;
    const WTF::String& path = pathString->toWTFString(BunString::ZeroCopy);
    for (size_t i = 0, total = callbacks.size(); i < total && *shouldContinue; ++i) {

        if (i > 0) {
            OnBeforeParseResult__reset(onBeforeParseResult);
        }

        if (filters[i].match(vm, path)) {
            Bun::NapiExternal* external = callbacks[i].external;
            ASSERT(onBeforeParseArgs != nullptr);
            if (external) {
                onBeforeParseArgs->external = external->value();
            } else {
                onBeforeParseArgs->external = nullptr;
            }

            JSBundlerPluginNativeOnBeforeParseCallback callback = callbacks[i].callback;
            const char* name = callbacks[i].name ? callbacks[i].name : "<unknown>";
            CrashHandler__setInsideNativePlugin(name);
            callback(onBeforeParseArgs, onBeforeParseResult);
            CrashHandler__setInsideNativePlugin(nullptr);

            count++;
        }

        if (OnBeforeParsePlugin__isDone(bunContextPtr)) {
            return count;
        }
    }

    return count;
}
JSC_DEFINE_HOST_FUNCTION(jsBundlerPluginFunction_onBeforeParse, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSBundlerPlugin* thisObject = pluginReceiver(globalObject, callFrame);
    if (!thisObject || throwIfOfAnotherThread(globalObject, thisObject)) [[unlikely]]
        return {};

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (thisObject->plugin.tombstoned) {
        return JSC::JSValue::encode(JSC::jsUndefined());
    }

    // Clone the regexp so we don't have to worry about it being used concurrently with the JS thread.
    // TODO: Should we have a regexp object for every thread in the thread pool? Then we could avoid using
    // a mutex to synchronize access to the same regexp from multiple threads.
    auto* jsRegexp = dynamicDowncast<JSC::RegExpObject>(callFrame->argument(0));
    if (!jsRegexp) [[unlikely]] {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Expected filter (1st argument) to be a RegExp"_s);
        return {};
    }
    RegExp* reggie = jsRegexp->regExp();
    RegExp* newRegexp = RegExp::create(vm, reggie->pattern(), reggie->flags());

    WTF::String namespaceStr = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (namespaceStr == "file"_s) {
        namespaceStr = String();
    }

    JSC::JSValue node_addon = callFrame->argument(2);
    if (!node_addon.isObject()) {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Expected node_addon (2nd argument) to be an object"_s);
        return {};
    }

    JSC::JSValue on_before_parse_symbol_js = callFrame->argument(3);
    if (!on_before_parse_symbol_js.isString()) {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Expected on_before_parse_symbol (3rd argument) to be a string"_s);
        return {};
    }
    WTF::String on_before_parse_symbol = on_before_parse_symbol_js.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // The dlopen *void handle is attached to the node_addon as a NapiExternal
    JSValue napiDlopenHandle = node_addon.getObject()->get(globalObject, WebCore::builtinNames(vm).napiDlopenHandlePrivateName());
    RETURN_IF_EXCEPTION(scope, {});
    Bun::NapiExternal* napi_external = dynamicDowncast<Bun::NapiExternal>(napiDlopenHandle);
    if (!napi_external) [[unlikely]] {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Expected node_addon (2nd argument) to have a napiDlopenHandle property"_s);
        return {};
    }
    void* dlopen_handle = napi_external->value();
    UTF8CString utf8 = makeUTF8CString(on_before_parse_symbol);

#if OS(WINDOWS)
    void* on_before_parse_symbol_ptr = reinterpret_cast<void*>(GetProcAddress((HMODULE)dlopen_handle, utf8.legacyCStringPointer()));
    const char** native_plugin_name = (const char**)GetProcAddress((HMODULE)dlopen_handle, "BUN_PLUGIN_NAME");
#else
    void* on_before_parse_symbol_ptr = dlsym(dlopen_handle, utf8.legacyCStringPointer());
    const char** native_plugin_name = (const char**)dlsym(dlopen_handle, "BUN_PLUGIN_NAME");
#endif

    if (!on_before_parse_symbol_ptr) {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, makeString("Could not find the symbol \""_s, on_before_parse_symbol, "\" in the given napi module."_s));
        return {};
    }

    JSBundlerPluginNativeOnBeforeParseCallback callback = reinterpret_cast<JSBundlerPluginNativeOnBeforeParseCallback>(on_before_parse_symbol_ptr);

    JSC::JSValue external = callFrame->argument(4);
    NapiExternal* externalPtr = nullptr;
    if (!external.isUndefinedOrNull()) {
        externalPtr = dynamicDowncast<Bun::NapiExternal>(external);
        if (!externalPtr) [[unlikely]] {
            Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Expected external (3rd argument) to be a NAPI external"_s);
            return {};
        }
    }

    // Check after the last conversion that can run user code, so nothing runs between the check and the appends.
    if (thisObject->plugin.filtersFrozen) [[unlikely]]
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_STATE, "onBeforeParse() called after the build started"_s);

    if (externalPtr)
        thisObject->plugin.onBeforeParseExternals.append(vm, thisObject, externalPtr);

    thisObject->plugin.onBeforeParse.append(vm, newRegexp, namespaceStr, callback, native_plugin_name ? *native_plugin_name : nullptr, externalPtr);

    return JSC::JSValue::encode(JSC::jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsBundlerPluginFunction_addError, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSBundlerPlugin* thisObject = pluginReceiver(globalObject, callFrame);
    if (!thisObject) [[unlikely]]
        return {};
    if (belongsToAnotherThread(thisObject)) [[unlikely]]
        return repeatCallOnThreadOf(thisObject, globalObject, callFrame);

    if (auto request = thisObject->plugin.takeRequest(pluginRequestID(callFrame)))
        thisObject->plugin.addError(request->context, thisObject, JSValue::encode(callFrame->argument(1)), static_cast<uint8_t>(request->kind));

    return JSC::JSValue::encode(JSC::jsUndefined());
}
JSC_DEFINE_HOST_FUNCTION(jsBundlerPluginFunction_onLoadAsync, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSBundlerPlugin* thisObject = pluginReceiver(globalObject, callFrame);
    if (!thisObject) [[unlikely]]
        return {};
    if (belongsToAnotherThread(thisObject)) [[unlikely]]
        return repeatCallOnThreadOf(thisObject, globalObject, callFrame);

    if (void* context = thisObject->plugin.takeRequest(BundlerPlugin::RequestKind::Load, pluginRequestID(callFrame))) {
        thisObject->plugin.onLoadAsync(
            context,
            JSValue::encode(callFrame->argument(1)),
            JSValue::encode(callFrame->argument(2)),
            JSValue::encode(callFrame->argument(3)));
    }

    return JSC::JSValue::encode(JSC::jsUndefined());
}
JSC_DEFINE_HOST_FUNCTION(jsBundlerPluginFunction_onResolveAsync, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSBundlerPlugin* thisObject = pluginReceiver(globalObject, callFrame);
    if (!thisObject) [[unlikely]]
        return {};
    if (belongsToAnotherThread(thisObject)) [[unlikely]]
        return repeatCallOnThreadOf(thisObject, globalObject, callFrame);

    if (void* context = thisObject->plugin.takeRequest(BundlerPlugin::RequestKind::Resolve, pluginRequestID(callFrame))) {
        thisObject->plugin.onResolveAsync(
            context,
            JSValue::encode(callFrame->argument(1)),
            JSValue::encode(callFrame->argument(2)),
            JSValue::encode(callFrame->argument(3)),
            JSValue::encode(callFrame->argument(4)),
            JSValue::encode(callFrame->argument(5)));
    }

    return JSC::JSValue::encode(JSC::jsUndefined());
}

extern "C" void JSBundlerPlugin__lockRequests(JSC::EncodedJSValue encodedPlugin)
{
    if (auto* pluginObject = dynamicDowncast<JSBundlerPlugin>(JSValue::decode(encodedPlugin)))
        pluginObject->plugin.lockRequests();
}

extern "C" void JSBundlerPlugin__unlockRequests(JSC::EncodedJSValue encodedPlugin)
{
    if (auto* pluginObject = dynamicDowncast<JSBundlerPlugin>(JSValue::decode(encodedPlugin)))
        pluginObject->plugin.unlockRequests();
}

extern "C" void* JSBundlerPlugin__heldRequest(JSC::EncodedJSValue encodedPlugin, BundlerPlugin::RequestID id, bool isLoad)
{
    auto* pluginObject = dynamicDowncast<JSBundlerPlugin>(JSValue::decode(encodedPlugin));
    if (!pluginObject) [[unlikely]]
        return nullptr;
    return pluginObject->plugin.heldRequest(isLoad ? BundlerPlugin::RequestKind::Load : BundlerPlugin::RequestKind::Resolve, id);
}

extern "C" void JSBundlerPlugin__releasePluginData(JSC::EncodedJSValue encodedPlugin, uint32_t buildId)
{
    auto* pluginObject = dynamicDowncast<JSBundlerPlugin>(JSValue::decode(encodedPlugin));
    if (!pluginObject)
        return;
    auto& vm = pluginObject->vm();
    JSValue value = pluginObject->getDirect(vm, Identifier::fromString(vm, "pluginData"_s));
    auto* builds = value ? dynamicDowncast<JSMap>(value) : nullptr;
    if (!builds)
        return;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    builds->remove(pluginObject->globalObject(), jsNumber(buildId));
    CLEAR_IF_EXCEPTION(scope);
}

extern "C" JSC::EncodedJSValue JSBundlerPlugin__appendDeferPromise(Bun::JSBundlerPlugin* pluginObject)
{
    auto* vm = &pluginObject->vm();
    auto* globalObject = pluginObject->globalObject();

    JSPromise* ret = JSPromise::create(*vm, globalObject->promiseStructure());
    pluginObject->plugin.deferredPromises.append(*vm, pluginObject, ret);

    return JSC::JSValue::encode(ret);
}

JSC_DEFINE_HOST_FUNCTION(jsBundlerPluginFunction_generateDeferPromise, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSBundlerPlugin* thisObject = pluginReceiver(globalObject, callFrame);
    if (!thisObject) [[unlikely]]
        return {};
    if (belongsToAnotherThread(thisObject)) [[unlikely]]
        return repeatCallOnThreadOf(thisObject, globalObject, callFrame);

    void* context = thisObject->plugin.heldRequest(BundlerPlugin::RequestKind::Load, pluginRequestID(callFrame));
    // Only a request the plugins still hold can defer: once answered it is the bundle thread's again.
    if (!context) {
        auto& vm = JSC::getVM(globalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        return Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_STATE, ".defer() called after the onLoad callback settled"_s);
    }
    return JSBundlerPlugin__onDefer(context, globalObject);
}

void JSBundlerPlugin::finishCreation(JSC::VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    this->onLoadFunction.initLater(
        [](const JSC::LazyProperty<JSBundlerPlugin, JSC::JSFunction>::Initializer& init) {
            auto& vm = init.vm;
            auto* globalObject = init.owner->globalObject();

            init.set(
                JSC::JSFunction::create(vm, globalObject, WebCore::bundlerPluginRunOnLoadPluginsCodeGenerator(vm), globalObject));
        });

    this->onResolveFunction.initLater(
        [](const JSC::LazyProperty<JSBundlerPlugin, JSC::JSFunction>::Initializer& init) {
            auto& vm = init.vm;
            auto* globalObject = init.owner->globalObject();

            init.set(
                JSC::JSFunction::create(vm, globalObject, WebCore::bundlerPluginRunOnResolvePluginsCodeGenerator(vm), globalObject));
        });

    this->setupFunction.initLater(
        [](const JSC::LazyProperty<JSBundlerPlugin, JSC::JSFunction>::Initializer& init) {
            auto& vm = init.vm;
            auto* globalObject = init.owner->globalObject();

            init.set(
                JSC::JSFunction::create(vm, globalObject, WebCore::bundlerPluginRunSetupFunctionCodeGenerator(vm), globalObject));
        });

    // Every property the builtins in BundlerPlugin.ts read from this object must be an own property.
    this->putDirect(vm, Identifier::fromString(vm, String("onLoad"_s)), jsUndefined(), 0);
    this->putDirect(vm, Identifier::fromString(vm, String("onResolve"_s)), jsUndefined(), 0);
    this->putDirect(vm, Identifier::fromString(vm, String("onEndCallbacks"_s)), jsUndefined(), 0);
    this->putDirect(vm, Identifier::fromString(vm, String("promises"_s)), jsUndefined(), 0);
    for (auto name : { "startMessages"_s, "dispose"_s, "lastAttributes"_s, "pendingRequests"_s, "requestsByFile"_s, "runRequest"_s, "runOnResolveCallbacks"_s, "bindings"_s, "pluginData"_s, "dataForOnLoad"_s, "loadPluginData"_s, "storePluginData"_s })
        this->putDirect(vm, Identifier::fromString(vm, name), jsUndefined(), 0);
    Bun::reifyStaticPropertyTable(vm, JSBundlerPlugin::info(), JSBundlerPluginHashTable, *this);
}

extern "C" bool JSBundlerPlugin__anyLoadMatches(Bun::JSBundlerPlugin* pluginObject, Bun::OwnedString* namespaceString, Bun::OwnedString* path)
{
    return pluginObject->plugin.anyLoadMatchesCrossThread(pluginObject->vm(), namespaceString, path);
}

extern "C" bool JSBundlerPlugin__anyResolveMatches(Bun::JSBundlerPlugin* pluginObject, FfiSlice<Latin1Character> importerNamespace, Bun::OwnedString* path)
{
    // A namespace that a filter can have is ASCII (BundlerPlugin.ts checks it), so the UTF-8 bytes compare as Latin-1.
    return pluginObject->plugin.anyResolveMatchesCrossThread(pluginObject->vm(), std::span { importerNamespace.ptr, importerNamespace.len }, path);
}

extern "C" void JSBundlerPlugin__answerCancelled(uint8_t kind, void* context);

// The bundle thread hands an onResolve / onLoad request over to the plugins' (this) thread. From here it is
// answered exactly once, on this thread: by the plugin, or as cancelled if the plugin can no longer run.
template<typename BuildArguments>
static void dispatchRequest(Bun::JSBundlerPlugin* plugin, BundlerPlugin::RequestKind kind, void* context, JSFunction* function, BuildArguments&& buildArguments)
{
    JSC::JSGlobalObject* globalObject = plugin->globalObject();
    JSC::CallData callData = function ? JSC::getCallData(function) : JSC::CallData {};
    if (plugin->plugin.tombstoned || callData.type == JSC::CallData::Type::None) [[unlikely]] {
        JSBundlerPlugin__answerCancelled(static_cast<uint8_t>(kind), context);
        return;
    }
    auto id = plugin->plugin.holdRequest(kind, context);

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(plugin->vm());
    // The request could not be put to the plugin, or the plugin was terminated over it: it is answered as
    // cancelled (if the plugin has not answered already); the termination stays for the landing frame.
    auto cancel = [&] {
        if (plugin->plugin.takeRequest(kind, id))
            JSBundlerPlugin__answerCancelled(static_cast<uint8_t>(kind), context);
    };
    JSC::MarkedArgumentBuffer arguments;
    buildArguments(globalObject, scope, arguments, JSC::jsNumber(id));
    RETURN_IF_EXCEPTION(scope, cancel());

    call(globalObject, function, callData, plugin, arguments);

    if (auto* exception = scope.exception()) [[unlikely]] {
        if (!scope.tryClearException()) {
            cancel();
            return;
        }
        // The plugin threw before answering: that is its answer.
        if (plugin->plugin.takeRequest(kind, id))
            plugin->plugin.addError(context, plugin, JSC::JSValue::encode(exception), static_cast<uint8_t>(kind));
    }
}

extern "C" void JSBundlerPlugin__matchOnLoad(Bun::JSBundlerPlugin* plugin, Bun::OwnedString* namespaceString, Bun::OwnedString* path, void* context, uint8_t defaultLoaderId, uint8_t graph)
{
    dispatchRequest(plugin, BundlerPlugin::RequestKind::Load, context, plugin->onLoadFunction.get(plugin), [&](auto* globalObject, auto& scope, auto& arguments, JSValue id) {
        arguments.append(id);
        arguments.append(path->transferToJS(globalObject));
        RETURN_IF_EXCEPTION(scope, void());
        arguments.append(namespaceString->transferToJS(globalObject));
        RETURN_IF_EXCEPTION(scope, void());
        arguments.append(JSC::jsNumber(defaultLoaderId));
        arguments.append(JSC::jsNumber(graph));
    });
}

extern "C" void JSBundlerPlugin__matchOnResolve(Bun::JSBundlerPlugin* plugin, Bun::OwnedString* namespaceString, Bun::OwnedString* path, Bun::OwnedString* importer, Bun::OwnedString* resolveDir, void* context, uint8_t kindId, uint8_t graph)
{
    dispatchRequest(plugin, BundlerPlugin::RequestKind::Resolve, context, plugin->onResolveFunction.get(plugin), [&](auto* globalObject, auto& scope, auto& arguments, JSValue id) {
        arguments.append(path->transferToJS(globalObject));
        RETURN_IF_EXCEPTION(scope, void());
        arguments.append(namespaceString->transferToJS(globalObject));
        RETURN_IF_EXCEPTION(scope, void());
        arguments.append(importer->transferToJS(globalObject));
        RETURN_IF_EXCEPTION(scope, void());
        arguments.append(resolveDir->transferToJS(globalObject));
        RETURN_IF_EXCEPTION(scope, void());
        arguments.append(id);
        arguments.append(JSC::jsNumber(kindId));
        arguments.append(JSC::jsNumber(graph));
    });
}

extern "C" Bun::JSBundlerPlugin* JSBundlerPlugin__create(Zig::GlobalObject* globalObject, BunPluginTarget target)
{
    return JSBundlerPlugin::create(
        globalObject->vm(),
        globalObject,
        // TODO: cache this structure on the global object
        JSBundlerPlugin::createStructure(
            globalObject->vm(),
            globalObject,
            // Null prototype, so an accessor on Object.prototype can't get this object as its receiver.
            jsNull()),
        target);
}

extern "C" JSC::EncodedJSValue JSBundlerPlugin__loadAndResolvePluginsForServe(Bun::JSBundlerPlugin* plugin, JSC::EncodedJSValue encodedPlugins, JSC::EncodedJSValue encodedBunfigFolder)
{
    auto& vm = plugin->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* loadAndResolvePluginsForServeBuiltinFn = JSC::JSFunction::create(vm, plugin->globalObject(), WebCore::bundlerPluginLoadAndResolvePluginsForServeCodeGenerator(vm), plugin->globalObject());

    auto* runSetupFn = plugin->setupFunction.get(plugin);

    JSC::CallData callData = JSC::getCallData(loadAndResolvePluginsForServeBuiltinFn);
    if (callData.type == JSC::CallData::Type::None) [[unlikely]]
        return JSValue::encode(jsUndefined());

    MarkedArgumentBuffer arguments;
    arguments.append(JSValue::decode(encodedPlugins));
    arguments.append(JSValue::decode(encodedBunfigFolder));
    arguments.append(runSetupFn);

    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::profiledCall(plugin->globalObject(), ProfilingReason::API, loadAndResolvePluginsForServeBuiltinFn, callData, plugin, arguments)));
}

extern "C" JSC::EncodedJSValue JSBundlerPlugin__runSetupFunction(
    Bun::JSBundlerPlugin* plugin,
    JSC::EncodedJSValue encodedSetupFunction,
    JSC::EncodedJSValue encodedConfig,
    JSC::EncodedJSValue encodedOnstartPromisesArray,
    JSC::EncodedJSValue encodedIsLast,
    JSC::EncodedJSValue encodedIsBake)
{
    auto& vm = plugin->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* setupFunction = plugin->setupFunction.get(plugin);
    if (!setupFunction) [[unlikely]]
        return JSValue::encode(jsUndefined());

    JSC::CallData callData = JSC::getCallData(setupFunction);
    if (callData.type == JSC::CallData::Type::None) [[unlikely]]
        return JSValue::encode(jsUndefined());

    MarkedArgumentBuffer arguments;
    arguments.append(JSValue::decode(encodedSetupFunction));
    arguments.append(JSValue::decode(encodedConfig));
    arguments.append(JSValue::decode(encodedOnstartPromisesArray));
    arguments.append(JSValue::decode(encodedIsLast));
    arguments.append(JSValue::decode(encodedIsBake));
    arguments.append(setupFunction);
    // setup() can be any callable, and a callable Proxy isn't a JSFunction.
    auto* setupObject = JSValue::decode(encodedSetupFunction).getObject();
    auto* lexicalGlobalObject = setupObject ? setupObject->globalObject() : plugin->globalObject();

    auto result = JSC::profiledCall(lexicalGlobalObject, ProfilingReason::API, setupFunction, callData, plugin, arguments);
    RETURN_IF_EXCEPTION(scope, {}); // should be able to use RELEASE_AND_RETURN, no? observed it returning undefined with exception active

    return JSValue::encode(result);
}

extern "C" void JSBundlerPlugin__drainDeferred(Bun::JSBundlerPlugin* pluginObject, bool rejected)
{
    auto* globalObject = pluginObject->globalObject();
    MarkedArgumentBuffer arguments;
    pluginObject->plugin.deferredPromises.drainTo(pluginObject, arguments);
    ASSERT(!arguments.hasOverflowed());

    auto& vm = pluginObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    for (auto promiseValue : arguments) {
        JSPromise* promise = uncheckedDowncast<JSPromise>(promiseValue);
        if (rejected) {
            promise->reject(vm, JSC::jsUndefined());
        } else {
            promise->resolve(globalObject, vm, JSC::jsUndefined());
        }
        RETURN_IF_EXCEPTION(scope, );
    }
    RETURN_IF_EXCEPTION(scope, );
}

void BundlerPlugin::tombstone()
{
    tombstoned = true;
    lockRequests();
    auto requests = std::exchange(held, {});
    unlockRequests();
    for (auto& [id, request] : requests)
        JSBundlerPlugin__answerCancelled(static_cast<uint8_t>(request.kind), request.context);
}

extern "C" void JSBundlerPlugin__tombstone(Bun::JSBundlerPlugin* plugin)
{
    plugin->plugin.tombstone();
}

extern "C" void JSBundlerPlugin__freezeFilters(Bun::JSBundlerPlugin* plugin)
{
    plugin->plugin.filtersFrozen = true;
}

extern "C" JSC::EncodedJSValue JSBundlerPlugin__runOnEndCallbacks(Bun::JSBundlerPlugin* plugin, JSC::EncodedJSValue encodedBuildPromise, JSC::EncodedJSValue encodedBuildResult, JSC::EncodedJSValue encodedRejection, bool throwOnError)
{
    auto& vm = plugin->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = plugin->globalObject();

    // TODO: have a prototype for JSBundlerPlugin that this is put on instead of re-creating the function on each usage
    auto* runOnEndCallbacksFn = JSC::JSFunction::create(vm, globalObject,
        WebCore::bundlerPluginRunOnEndCallbacksCodeGenerator(vm), globalObject);

    JSC::CallData callData = JSC::getCallData(runOnEndCallbacksFn);
    if (callData.type == JSC::CallData::Type::None) [[unlikely]] {
        return JSValue::encode(jsUndefined());
    }

    MarkedArgumentBuffer arguments;
    arguments.append(JSValue::decode(encodedBuildPromise));
    arguments.append(JSValue::decode(encodedBuildResult));
    arguments.append(JSValue::decode(encodedRejection));
    arguments.append(jsBoolean(throwOnError));

    // TODO: use AsyncContextFrame?
    auto result
        = JSC::profiledCall(globalObject, ProfilingReason::API, runOnEndCallbacksFn, callData, plugin, arguments);
    RETURN_IF_EXCEPTION(scope, {});

    return JSValue::encode(result);
}

extern "C" int JSBundlerPlugin__callOnBeforeParsePlugins(
    Bun::JSBundlerPlugin* plugin,
    void* bunContextPtr,
    const BunString* namespaceStr,
    const BunString* pathString,
    OnBeforeParseArguments* onBeforeParseArgs,
    OnBeforeParseResult* onBeforeParseResult,
    int* shouldContinue)
{
    return plugin->plugin.onBeforeParse.call(plugin->vm(), &plugin->plugin, shouldContinue, bunContextPtr, namespaceStr, pathString, onBeforeParseArgs, onBeforeParseResult);
}

extern "C" int JSBundlerPlugin__hasOnBeforeParsePlugins(Bun::JSBundlerPlugin* plugin)
{
    return plugin->plugin.onBeforeParse.namespaceCallbacks.size() > 0 || plugin->plugin.onBeforeParse.fileCallbacks.size() > 0;
}

extern "C" JSC::JSGlobalObject* JSBundlerPlugin__globalObject(Bun::JSBundlerPlugin* plugin)
{
    return plugin->m_globalObject;
}

} // namespace Bun
