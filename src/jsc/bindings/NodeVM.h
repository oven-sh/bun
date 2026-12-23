#pragma once

#include "root.h"
#include "ZigGlobalObject.h"
#include "BunGlobalScope.h"

#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/VM.h>

#include "headers-handwritten.h"
#include "BunClientData.h"
#include <JavaScriptCore/CallFrame.h>
#include <JavaScriptCore/Nodes.h>

namespace JSC {
class ParserError;
}

namespace Bun {

class NodeVMGlobalObject;
class NodeVMContextOptions;
class CompileFunctionOptions;

namespace NodeVM {

RefPtr<JSC::CachedBytecode> getBytecode(JSGlobalObject* globalObject, JSC::SourceCodeType, const JSC::SourceCode& source);
bool extractCachedData(JSValue cachedDataValue, WTF::Vector<uint8_t>& outCachedData);
JSC::JSUint8Array* createCachedDataBuffer(JSGlobalObject* globalObject, std::span<const uint8_t> bytecode);
// Returns null unless `cachedData` is intact output from createCachedDataBuffer().
// Copies the bytecode because a decoded code block keeps reading it after decodeCodeBlock() returns.
RefPtr<JSC::CachedBytecode> unwrapCachedData(std::span<const uint8_t> cachedData);
String stringifyAnonymousFunction(JSGlobalObject* globalObject, const ArgList& args, ThrowScope& scope, int* outOffset);
JSC::EncodedJSValue createCachedData(JSGlobalObject* globalObject, const JSC::SourceCode& source);
bool handleException(JSGlobalObject* globalObject, VM& vm, NakedPtr<JSC::Exception> exception, ThrowScope& throwScope);
// `url` must be caller-resolved: `new Script` falls back to evalmachine.<anonymous>
// when no filename was provided; compileFunction has no such default.
void decorateParseErrorStack(JSGlobalObject* globalObject, VM& vm, JSObject* error, StringView sourceString, const String& url, const JSC::ParserError& parseError, OrdinalNumber lineOffset);
inline NodeVMOptionNames& optionNames(JSC::VM& vm) { return WebCore::clientData(vm)->nodeVMOptionNames(); }
// The file: URL that code compiled under `filename` has as its origin.
const WTF::URL& sourceOriginURL(JSC::VM&, const String& filename);
// Lowers offset if needed so that offset + 1 + sourceLength fits in an int, JSC's position type.
OrdinalNumber clampOffsetForSource(OrdinalNumber offset, unsigned sourceLength);
// JSC adds a provider's start position to derived lines and columns as unsigned numbers, so this clamps at zero.
TextPosition providerStartPosition(OrdinalNumber lineOffset, OrdinalNumber columnOffset);
// `codeGenerationKey`: optionNames(vm).codeGeneration(vm) or optionNames(vm).contextCodeGeneration(vm).
void getNodeVMContextOptions(JSGlobalObject* globalObject, JSC::VM& vm, JSC::ThrowScope& scope, JSValue optionsArg, NodeVMContextOptions& outOptions, const JSC::Identifier& codeGenerationKey, JSValue* importer);
NodeVMGlobalObject* getGlobalObjectFromContext(JSGlobalObject* globalObject, JSValue contextValue, bool canThrow);
JSC::EncodedJSValue INVALID_ARG_VALUE_VM_VARIATION(JSC::ThrowScope& throwScope, JSC::JSGlobalObject* globalObject, WTF::ASCIILiteral name, JSC::JSValue value);
// For vm.compileFunction we need to return an anonymous function expression. This code is adapted from/inspired by JSC::constructFunction, which is used for function declarations.
JSC::JSFunction* constructAnonymousFunction(JSC::JSGlobalObject* globalObject, const ArgList& args, const SourceOrigin& sourceOrigin, CompileFunctionOptions&& options, JSC::SourceTaintedOrigin sourceTaintOrigin, JSC::JSScope* scope);
JSPromise* importModule(JSGlobalObject* globalObject, JSString* moduleNameValue, RefPtr<JSC::ScriptFetchParameters> parameters, const SourceOrigin& sourceOrigin, JSC::ModulePhase);
// The name of the phase of an import: "source" and "evaluation" are the names of Node, which has none yet for a deferred import.
inline ASCIILiteral importPhaseName(JSC::ModulePhase phase)
{
    switch (phase) {
    case JSC::ModulePhase::Source:
        return "source"_s;
    case JSC::ModulePhase::Defer:
        return "defer"_s;
    case JSC::ModulePhase::Evaluation:
        break;
    }
    return "evaluation"_s;
}
bool isContext(JSC::JSGlobalObject* globalObject, JSValue);
// Whether `realm` is a context's and `function` is not of that context.
bool isOutsideOfContext(JSC::JSGlobalObject* realm, JSObject* function);
// Returns false for an invalid `contextArg`. `contextifiedObject` is null for vm.constants.DONT_CONTEXTIFY.
bool getContextArg(JSC::JSGlobalObject* globalObject, JSValue contextArg, JSObject*& contextifiedObject);
bool isUseMainContextDefaultLoaderConstant(JSC::JSGlobalObject* globalObject, JSValue value);

} // namespace NodeVM

class BaseVMOptions {
public:
    String filename;
    OrdinalNumber lineOffset = OrdinalNumber::fromZeroBasedInt(0);
    OrdinalNumber columnOffset = OrdinalNumber::fromZeroBasedInt(0);
    bool failed = false;
    bool filenameProvided = false;

    BaseVMOptions() = default;
    BaseVMOptions(String filename);

    bool fromJS(JSC::JSGlobalObject* globalObject, JSC::VM& vm, JSC::ThrowScope& scope, JSC::JSValue optionsArg);
    bool validateProduceCachedData(JSC::JSGlobalObject* globalObject, JSC::VM& vm, JSC::ThrowScope& scope, JSObject* options, bool& outProduceCachedData);
    bool validateCachedData(JSC::JSGlobalObject* globalObject, JSC::VM& vm, JSC::ThrowScope& scope, JSObject* options, WTF::Vector<uint8_t>& outCachedData);
    bool validateTimeout(JSC::JSGlobalObject* globalObject, JSC::VM& vm, JSC::ThrowScope& scope, JSObject* options, std::optional<int64_t>& outTimeout);
};

class CompileFunctionOptions : public BaseVMOptions {
public:
    WTF::Vector<uint8_t> cachedData;
    JSGlobalObject* parsingContext = nullptr;
    JSValue contextExtensions {};
    bool produceCachedData = false;
    bool cachedDataProvided = false;

    using BaseVMOptions::BaseVMOptions;

    bool fromJS(JSC::JSGlobalObject* globalObject, JSC::VM& vm, JSC::ThrowScope& scope, JSC::JSValue optionsArg, JSValue* importer);
};

class NodeVMContextOptions final {
public:
    bool allowStrings = true;
    bool allowWasm = true;
    // microtaskMode: "afterEvaluate" — the context gets its own microtask
    // queue, drained only after each script/module evaluation (Node's
    // own_microtask_queue contextify behavior).
    bool ownMicrotaskQueue = false;
    bool isShadowRealm = false;
};

// This class represents a sandboxed global object for vm contexts
class NodeVMGlobalObject final : public Bun::GlobalScope {
public:
    using Base = Bun::GlobalScope;

    // ProhibitsPropertyCaching is needed even without a contextified object, since an inline cache calls accessors with the scope as `this`.
    static constexpr unsigned StructureFlags = Base::StructureFlags | JSC::OverridesGetOwnPropertySlot | JSC::InterceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero | JSC::OverridesPut | JSC::OverridesGetOwnPropertyNames | JSC::GetOwnPropertySlotMayBeWrongAboutDontEnum | JSC::ProhibitsPropertyCaching;
    static constexpr JSC::DestructionMode needsDestruction = NeedsDestruction;

    template<typename, JSC::SubspaceAccess mode> static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm);
    // `contextifiedObject` is null for vm.constants.DONT_CONTEXTIFY.
    static NodeVMGlobalObject* create(JSC::VM& vm, NodeVMContextOptions options, JSValue importer, JSObject* contextifiedObject);
    static Structure* createStructure(JSC::VM& vm);
    static const JSC::GlobalObjectMethodTable& globalObjectMethodTable();

    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;

    ~NodeVMGlobalObject();

    void finishCreation(JSC::VM&);
    static void destroy(JSCell* cell);
    JSObject* contextifiedObject() const { return m_sandbox.get(); }
    // The object vm.createContext() returns for this context.
    JSObject* contextObject() const { return m_sandbox ? m_sandbox.get() : globalThis(); }
    bool isShadowRealm() const { return m_contextOptions.isShadowRealm; }
    bool hasOwnMicrotaskQueue() const { return m_contextOptions.ownMicrotaskQueue; }
    // Performs a microtask checkpoint on this context's own queue
    // (microtaskMode: "afterEvaluate" contexts only; no-op otherwise).
    void drainOwnMicrotasks();
    JSValue dynamicImportCallback() const { return m_dynamicImportCallback.get(); }
    Structure* callSiteStructure() const { return m_callSiteStructure.getInitializedOnMainThread(this); }

    // Override property access to delegate to contextified object
    static bool getOwnPropertySlot(JSObject*, JSGlobalObject*, JSC::PropertyName, JSC::PropertySlot&);
    static bool getOwnPropertySlotByIndex(JSObject*, JSGlobalObject*, unsigned index, JSC::PropertySlot&);
    static bool put(JSCell*, JSGlobalObject*, JSC::PropertyName, JSC::JSValue, JSC::PutPropertySlot&);
    static bool putByIndex(JSCell*, JSGlobalObject*, unsigned index, JSC::JSValue, bool shouldThrow);
    static void getOwnPropertyNames(JSObject*, JSGlobalObject*, JSC::PropertyNameArrayBuilder&, JSC::DontEnumPropertiesMode);
    static bool defineOwnProperty(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, const PropertyDescriptor& descriptor, bool shouldThrow);
    static bool deleteProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSC::DeletePropertySlot& slot);
    static bool deletePropertyByIndex(JSCell*, JSGlobalObject*, unsigned index);
    static bool setPrototype(JSObject*, JSGlobalObject*, JSValue prototype, bool shouldThrowIfCantSet);
    static JSC::JSPromise* moduleLoaderImportModule(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSString* moduleNameValue, RefPtr<JSC::ScriptFetchParameters> parameters, const JSC::SourceOrigin&, JSC::ModulePhase);
#if !defined(BUN_DISABLE_SHADOW_REALM)
    static JSGlobalObject* deriveShadowRealmGlobalObject(JSGlobalObject*);
#endif

private:
    static bool putOverContextifiedObject(NodeVMGlobalObject*, JSGlobalObject*, JSC::PropertyName, JSC::JSValue, JSC::PutPropertySlot&);
    static bool putWithOtherReceiver(NodeVMGlobalObject*, JSGlobalObject*, JSC::PropertyName, JSC::JSValue, JSC::PutPropertySlot&);
    static bool putAfterRefusal(NodeVMGlobalObject*, JSGlobalObject*, JSC::PropertyName, std::optional<uint32_t> index, JSC::JSValue, JSC::PutPropertySlot&, bool isReadOnlyThere);
    static bool putOnGlobalOnly(NodeVMGlobalObject*, JSGlobalObject*, JSC::PropertyName, std::optional<uint32_t> index, JSC::JSValue, JSC::PutPropertySlot&);

    // The contextified object that acts as the global proxy
    WriteBarrier<JSObject> m_sandbox;
    WriteBarrier<Unknown> m_dynamicImportCallback;
    LazyClassStructure m_callSiteStructure;
    NodeVMContextOptions m_contextOptions {};
    // The name that putOnGlobalOnly() is storing. Every definition of that name meanwhile stays on the global.
    UniquedStringImpl* m_nameStoredOnGlobalOnly { nullptr };

    NodeVMGlobalObject(VM& vm, Structure* structure, NodeVMContextOptions contextOptions, JSValue importer);
};

// Helper functions to create vm contexts and run code
JSC::JSValue createNodeVMBinding(Zig::GlobalObject*);
void configureNodeVM(JSC::VM&, Zig::GlobalObject*);

// VM module functions
JSC_DECLARE_HOST_FUNCTION(vmModule_createContext);
JSC_DECLARE_HOST_FUNCTION(vmModule_isContext);
JSC_DECLARE_HOST_FUNCTION(jsFunctionSetNewContextsHaveGC);

} // namespace Bun
