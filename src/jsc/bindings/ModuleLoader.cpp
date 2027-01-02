#include "root.h"
#include "RemovableFeatures.h"

#include "headers-handwritten.h"
#include "CodeGenerationFromStrings.h"
#include "JavaScriptCore/JSGlobalObject.h"
#include "ModuleLoader.h"
#include "NodeCommandLine.h"
#include "NodeRequireModule.h"
#include "ModuleHooks.h"
#include "JavaScriptCore/Identifier.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSCJSValueInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSInternalFieldObjectImpl.h>

#include "ZigSourceProvider.h"

#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/OptionsList.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/ScriptExecutable.h>
#include <JavaScriptCore/SourceOrigin.h>
#include <JavaScriptCore/StackFrame.h>
#include <JavaScriptCore/StackVisitor.h>
#include <JavaScriptCore/JSONObject.h>

#include "EventEmitter.h"
#include "JSEventEmitter.h"

#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/JSModuleNamespaceObject.h>
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/JSMapInlines.h>

#include "../modules/ObjectModule.h"
#include "JSCommonJSModule.h"
#include "BunCompiledModules.h"
#include "InternalModuleRegistryConstants.h"
#include "IsolatedModuleCache.h"
#include "ModuleGraph.h"
#include "ErrorCode.h"
#include "../modules/_NativeModule.h"

#include "JSCommonJSExtensions.h"

#include "BunProcess.h"

extern "C" const bool Bun__reportsDependencies;
extern "C" void Bun__reportDependency(const BunString* key);

namespace Bun {
using namespace JSC;
using namespace Zig;
using namespace WebCore;

static JSC::JSValue parseJSONModule(JSC::JSGlobalObject* globalObject, const WTF::String& source)
{
    if (Bun__pretendsToBeNode && source.containsOnly<isASCIIWhitespace>()) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        throwSyntaxError(globalObject, scope, "Unexpected end of JSON input"_s);
        return {};
    }
    return JSC::callRemovable<JSC::RemovableFeature::JSONParse, JSC::RemovedFeatureStub::Throw, JSC::JSONParseWithException>(globalObject, source);
}

void addJSONFilePathToError(JSC::VM& vm, JSC::JSValue thrown, const WTF::String& path)
{
    auto* error = dynamicDowncast<JSC::ErrorInstance>(thrown);
    if (!error)
        return;
    if (auto* message = dynamicDowncast<JSString>(error->getDirect(vm, JSC::Identifiers::messageAtom())))
        error->putDirect(vm, JSC::Identifiers::messageAtom(), jsString(vm, makeString(path, ": "_s, message->tryGetValue().data).releaseImpl()), PropertyAttribute::DontEnum | 0);
}

extern "C" BunLoaderType Bun__getDefaultLoader(JSC::JSGlobalObject*, const BunString* specifier, const BunString* typeAttribute);

JSC::JSObject* createAsyncModuleRequiredError(JSC::JSGlobalObject* globalObject, const WTF::String& specifier)
{
#if ENABLE(AOT)
    if (globalObject->vm().hasCompiledCode()) [[unlikely]]
        JSC::AOT::didRejectRequire(globalObject, specifier);
#endif
    auto& vm = JSC::getVM(globalObject);
    auto* error = JSC::createTypeError(globalObject, makeString("require() async module \""_s, specifier, "\" is unsupported. use \"await import()\" instead."_s).impl());
    error->putDirect(vm, WebCore::builtinNames(vm).codePublicName(), jsNontrivialString(vm, "ERR_REQUIRE_ASYNC_MODULE"_s));
    return error;
}

static JSC::JSPromise* rejectedInternalPromise(JSC::JSGlobalObject* globalObject, JSC::JSValue value)
{
    auto& vm = JSC::getVM(globalObject);
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    auto scope = DECLARE_THROW_SCOPE(vm);
    scope.throwException(globalObject, value);
    return promise->rejectWithCaughtException(vm, scope);
}

static JSC::JSPromise* resolvedInternalPromise(JSC::JSGlobalObject* globalObject, JSC::JSValue value)
{
    auto& vm = JSC::getVM(globalObject);
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    promise->fulfill(vm, value);
    return promise;
}

// The source of a module whose default export is `value`. For the module of a `.wasm` file it also says that Bun::moduleLoaderModuleSource can make its module source object.
static JSC::JSSourceCode* exportDefaultObjectSourceCode(JSC::VM& vm, const ResolvedSource& source, JSC::JSValue value, const WTF::String& moduleKey)
{
    auto* sourceCode = createJSValueExportDefaultObjectSourceCode(vm, value, moduleKey);
    if (source.has_module_source)
        sourceCode->sourceCode().provider()->setModuleHasHostSource();
    return sourceCode;
}

JSC::JSObject* appendInternalModuleExports(Zig::GlobalObject* globalObject, JSC::JSObject* object, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues)
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    JSC::EnsureStillAliveScope stillAlive(object);

    PropertyNameArrayBuilder properties(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    object->methodTable()->getOwnPropertyNames(object, globalObject, properties, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(throwScope, nullptr);

    auto len = properties.size() + 1;
    exportNames.reserveCapacity(len);
    exportValues.ensureCapacity(len);

    bool hasDefault = false;
    bool hasLazyExports = false;

    for (auto& entry : properties) {
        if (entry == JSC::Identifiers::defaultAtom()) [[unlikely]] {
            hasDefault = true;
        }
        exportNames.append(entry);

        PropertySlot slot(object, PropertySlot::InternalMethodType::GetOwnProperty);
        bool hasOwn = object->methodTable()->getOwnPropertySlot(object, globalObject, entry, slot);
        RETURN_IF_EXCEPTION(throwScope, nullptr);
        // Accessors are how builtins defer loading (fs.ReadStream pulls in node:stream); JSC reads them off `object` on first binding.
        if (hasOwn && (slot.isCustom() || (slot.isAccessor() && Zig::isBunDefinedGetter(slot.getterSetter()->getter())))) {
            exportValues.append(JSValue());
            hasLazyExports = true;
            continue;
        }

        JSValue value = hasOwn ? slot.getValue(globalObject, entry) : object->get(globalObject, entry);
        RETURN_IF_EXCEPTION(throwScope, nullptr);
        exportValues.append(value);
    }

    if (!hasDefault) {
        exportNames.append(JSC::Identifiers::defaultAtom());
        exportValues.append(object);
    }

    return hasLazyExports ? object : nullptr;
}

// Converts an object from InternalModuleRegistry into { ...obj, default: obj }
static JSC::SyntheticSourceProvider::LazySyntheticSourceGenerator generateInternalModuleSourceCode(JSC::JSGlobalObject* globalObject, InternalModuleRegistry::Field moduleId)
{
    return [moduleId](JSC::JSGlobalObject* lexicalGlobalObject,
               JSC::Identifier moduleKey,
               Vector<JSC::Identifier, 4>& exportNames,
               JSC::MarkedArgumentBuffer& exportValues) -> JSC::JSObject* {
        auto& vm = JSC::getVM(lexicalGlobalObject);
        GlobalObject* globalObject = uncheckedDowncast<GlobalObject>(lexicalGlobalObject);
        auto throwScope = DECLARE_THROW_SCOPE(vm);

        JSValue requireResult = DeclaredModuleLoad::requireNamedAtRunTime(globalObject, moduleId, ErrorCode::ERR_MODULE_NOT_FOUND);
        RETURN_IF_EXCEPTION(throwScope, nullptr);
        auto* object = requireResult.getObject();
        if (!object) [[unlikely]] {
            // The program can replace what some of these modules export.
            exportNames.append(JSC::Identifiers::defaultAtom());
            exportValues.append(requireResult);
            return nullptr;
        }

        RELEASE_AND_RETURN(throwScope, appendInternalModuleExports(globalObject, object, exportNames, exportValues));
    };
}

static OnLoadResult handleOnLoadObjectResult(Zig::GlobalObject* globalObject, JSC::JSObject* object)
{
    OnLoadResult result {};
    result.type = OnLoadResultTypeObject;
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto& builtinNames = WebCore::builtinNames(vm);
    auto exportsValue = object->getIfPropertyExists(globalObject, builtinNames.exportsPublicName());
    if (scope.exception()) [[unlikely]] {
        result.type = OnLoadResultTypeError;
        result.value.error = scope.exception();
        (void)scope.tryClearException();
        return result;
    }
    if (exportsValue) {
        if (exportsValue.isObject()) {
            result.value.object = exportsValue;
            return result;
        }
    }

    scope.throwException(globalObject, createTypeError(globalObject, "\"object\" loader must return an \"exports\" object"_s));
    result.type = OnLoadResultTypeError;
    result.value.error = scope.exception();
    (void)scope.tryClearException();
    return result;
}

JSC::JSPromise* PendingVirtualModuleResult::internalPromise()
{
    return uncheckedDowncast<JSC::JSPromise>(internalField(2).get());
}

const ClassInfo PendingVirtualModuleResult::s_info = { "PendingVirtualModule"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(PendingVirtualModuleResult) };

PendingVirtualModuleResult* PendingVirtualModuleResult::create(VM& vm, Structure* structure)
{
    PendingVirtualModuleResult* mod = new (NotNull, allocateCell<PendingVirtualModuleResult>(vm)) PendingVirtualModuleResult(vm, structure);
    return mod;
}
Structure* PendingVirtualModuleResult::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(ObjectType, StructureFlags), info());
}

PendingVirtualModuleResult::PendingVirtualModuleResult(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

void PendingVirtualModuleResult::finishCreation(VM& vm, const WTF::String& specifier, const WTF::String& referrer)
{
    Base::finishCreation(vm);
    Base::internalField(0).set(vm, this, JSC::jsString(vm, specifier.impl()));
    Base::internalField(1).set(vm, this, JSC::jsString(vm, referrer.impl()));
    Base::internalField(2).set(vm, this, JSC::JSPromise::create(vm, globalObject()->promiseStructure()));
}

template<typename Visitor>
void PendingVirtualModuleResult::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<PendingVirtualModuleResult>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(PendingVirtualModuleResult);

PendingVirtualModuleResult* PendingVirtualModuleResult::create(JSC::JSGlobalObject* globalObject, const WTF::String& specifier, const WTF::String& referrer)
{
    auto* virtualModule = create(globalObject->vm(), static_cast<Zig::GlobalObject*>(globalObject)->pendingVirtualModuleResultStructure());
    virtualModule->finishCreation(globalObject->vm(), specifier, referrer);
    return virtualModule;
}

struct ModuleFetch {
    Bun::JSModuleGraph* graph;
    JSC::JSString* specifierJS;
    BunString* typeAttribute;
    BunPlugin::OnLoad::Matches& onLoad;
};

template<bool allowPromise>
static JSValue fetchESMSourceCode(
    Zig::GlobalObject* globalObject,
    Bun::JSModuleGraph* graph,
    JSC::JSString* specifierJS,
    ErrorableResolvedSource* res,
    BunString* specifier,
    BunString* referrer,
    BunString* typeAttribute,
    bool onLoadDeclined = false,
    const CodeString* pluginContents = nullptr);

static void waitForOnLoad(Zig::GlobalObject* globalObject, PendingVirtualModuleResult* pendingModule, JSC::JSPromise* promise, const BunPlugin::OnLoad::Matches& matches)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    pendingModule->internalField(PendingVirtualModuleResult::OnLoadPath).set(vm, pendingModule, matches.path);
    pendingModule->internalField(PendingVirtualModuleResult::OnLoadPromise).set(vm, pendingModule, promise);
    pendingModule->internalField(PendingVirtualModuleResult::OnLoadCallbacks).clear();
    if (matches.next < matches.callbacks.size()) {
        ArgList notAsked;
        ArgList(matches.callbacks).getSlice(matches.next, notAsked);
        JSArray* callbacks = JSC::constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), notAsked);
        RETURN_IF_EXCEPTION(scope, );
        pendingModule->internalField(PendingVirtualModuleResult::OnLoadCallbacks).set(vm, pendingModule, callbacks);
    }

    promise->performPromiseThenWithContext(vm, globalObject, globalObject->thenable(jsFunctionOnLoadObjectResultResolve), globalObject->thenable(jsFunctionOnLoadObjectResultReject), jsUndefined(), pendingModule);
}

// Tags the slice as UTF-8, like a file's bytes. An untagged EncodedSlice is read as Latin-1.
static EncodedSlice contentsFromBytes(const void* data, size_t length)
{
    if (!length)
        return {};
    return { reinterpret_cast<const unsigned char*>(reinterpret_cast<uintptr_t>(data) | (static_cast<uint64_t>(1) << 61)), length };
}

static OnLoadResult handleOnLoadResultNotPromise(Zig::GlobalObject* globalObject, JSC::JSValue objectValue, BunString* specifier, const BunString* typeAttribute, bool wasModuleMock)
{
    OnLoadResult result = {};
    result.type = OnLoadResultTypeError;
    auto& vm = JSC::getVM(globalObject);
    result.value.error = JSC::jsUndefined();
    auto scope = DECLARE_THROW_SCOPE(vm);
    BunLoaderType loader = Bun__getDefaultLoader(globalObject, specifier, typeAttribute);

    if (JSC::Exception* exception = dynamicDowncast<JSC::Exception>(objectValue)) {
        result.value.error = exception->value();
        scope.release();
        return result;
    }

    JSC::JSObject* object = objectValue.getObject();
    if (!object) [[unlikely]] {
        scope.throwException(globalObject, JSC::createError(globalObject, "Expected module mock to return an object"_s));
        result.value.error = scope.exception();
        (void)scope.tryClearException();
        result.type = OnLoadResultTypeError;
        return result;
    }

    if (wasModuleMock) {
        result.type = OnLoadResultTypeObject;
        result.value.object = objectValue;
        return result;
    }

    auto loaderValue = object->getIfPropertyExists(globalObject, JSC::Identifier::fromString(vm, "loader"_s));
    if (scope.exception()) [[unlikely]] {
        result.value.error = scope.exception();
        (void)scope.tryClearException();
        return result;
    }
    if (loaderValue) {
        if (!loaderValue.isUndefinedOrNull()) {
            // If a loader is passed, we must validate it
            loader = BunLoaderTypeNone;

            JSC::JSString* loaderJSString = loaderValue.toStringOrNull(globalObject);
            if (auto ex = scope.exception()) [[unlikely]] {
                result.value.error = ex;
                (void)scope.tryClearException();
                return result;
            }
            if (loaderJSString) {
                WTF::String loaderString { loaderJSString->value(globalObject)->get() };
                RETURN_IF_EXCEPTION(scope, result);
                if (loaderString == "js"_s) {
                    loader = BunLoaderTypeJS;
                } else if (loaderString == "object"_s) {
                    RELEASE_AND_RETURN(scope, handleOnLoadObjectResult(globalObject, object));
                } else if (loaderString == "jsx"_s) {
                    loader = BunLoaderTypeJSX;
                } else if (loaderString == "ts"_s) {
                    loader = BunLoaderTypeTS;
                } else if (loaderString == "tsx"_s) {
                    loader = BunLoaderTypeTSX;
                } else if (loaderString == "json"_s) {
                    loader = BunLoaderTypeJSON;
                } else if (loaderString == "jsonc"_s) {
                    loader = BunLoaderTypeJSONC;
                } else if (loaderString == "json5"_s) {
                    loader = BunLoaderTypeJSON5;
                } else if (loaderString == "toml"_s) {
                    loader = BunLoaderTypeTOML;
                } else if (loaderString == "yaml"_s) {
                    loader = BunLoaderTypeYAML;
                } else if (loaderString == "md"_s) {
                    loader = BunLoaderTypeMD;
                } else if (loaderString == "xml"_s) {
                    loader = BunLoaderTypeXML;
                } else if (loaderString == "text"_s) {
                    loader = BunLoaderTypeText;
                } else if (loaderString == "css"_s) {
                    loader = BunLoaderTypeCSS;
                }
            }
        }
    }

    if (loader == BunLoaderTypeNone) [[unlikely]] {
        throwException(globalObject, scope, createError(globalObject, "Expected loader to be one of \"js\", \"jsx\", \"object\", \"ts\", \"tsx\", \"json\", \"jsonc\", \"json5\", \"toml\", \"yaml\", \"xml\", \"text\", \"md\", or \"css\""_s));
        result.value.error = scope.exception();
        (void)scope.tryClearException();
        return result;
    }

    result.value.sourceText.loader = loader;
    result.value.sourceText.moduleType = 0;
    result.value.sourceText.isFromModuleHooks = false;
    result.value.sourceText.value = JSValue {};
    result.value.sourceText.string = {};

    auto contentsValue = object->getIfPropertyExists(globalObject, JSC::Identifier::fromString(vm, "contents"_s));
    if (scope.exception()) [[unlikely]] {
        result.value.error = scope.exception();
        (void)scope.tryClearException();
        return result;
    }
    // While the transpiler reads the bytes, another thread can write to a SharedArrayBuffer.
    auto copyContents = [&](std::span<const uint8_t> bytes) -> bool {
        if (!result.sourceTextCopy.tryAppend(bytes)) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            result.value.error = scope.exception();
            (void)scope.tryClearException();
            return false;
        }
        result.value.sourceText.string = contentsFromBytes(result.sourceTextCopy.span().data(), result.sourceTextCopy.size());
        return true;
    };
    if (contentsValue) {
        if (contentsValue.isString()) {
            JSC::JSString* contentsJSString = contentsValue.toStringOrNull(globalObject);
            RETURN_IF_EXCEPTION(scope, result);
            if (contentsJSString) {
                auto contents = contentsJSString->view(globalObject);
                RETURN_IF_EXCEPTION(scope, result);
                result.value.sourceText.string = Zig::toEncodedSlice(contents.data);
                result.value.sourceText.value = contents.owner;
            }
        } else if (JSC::JSArrayBufferView* view = dynamicDowncast<JSC::JSArrayBufferView>(contentsValue)) {
            if (!copyContents(view->span()))
                return result;
            result.value.sourceText.value = contentsValue;
        } else if (JSC::JSArrayBuffer* buffer = dynamicDowncast<JSC::JSArrayBuffer>(contentsValue)) {
            if (!copyContents(buffer->impl()->span()))
                return result;
            result.value.sourceText.value = contentsValue;
        }
    }

    if (result.value.sourceText.value.isEmpty()) [[unlikely]] {
        throwException(globalObject, scope, createError(globalObject, "Expected \"contents\" to be a string, an ArrayBufferView or an ArrayBuffer"_s));
        result.value.error = scope.exception();
        (void)scope.tryClearException();
        return result;
    }

    result.type = OnLoadResultTypeCode;
    return result;
}

static OnLoadResult handleOnLoadResult(Zig::GlobalObject* globalObject, JSC::JSValue objectValue, BunString* specifier, const BunString* typeAttribute, bool wasModuleMock)
{
    if (dynamicDowncast<JSC::JSPromise>(objectValue)) {
        OnLoadResult result = {};
        result.type = OnLoadResultTypePromise;
        result.value.promise = objectValue;
        result.wasMock = wasModuleMock;
        return result;
    }

    return handleOnLoadResultNotPromise(globalObject, objectValue, specifier, typeAttribute, wasModuleMock);
}

// Returns empty when require() should return the module namespace object instead.
static JSValue commonJSExportsOfObjectModule(Zig::GlobalObject* globalObject, JSC::JSObject* object, JSC::JSObject* moduleMock)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (auto* mockedCommonJSModule = moduleMock ? dynamicDowncast<JSCommonJSModule>(object) : nullptr)
        RELEASE_AND_RETURN(scope, mockedCommonJSModule->exportsObject());

    auto esModuleValue = object->getIfPropertyExists(globalObject, JSC::Identifiers::__esModuleAtom());
    RETURN_IF_EXCEPTION(scope, {});
    if (esModuleValue && esModuleValue.toBoolean(globalObject)) {
        auto defaultValue = object->getIfPropertyExists(globalObject, JSC::Identifiers::defaultAtom());
        RETURN_IF_EXCEPTION(scope, {});
        if (defaultValue && !defaultValue.isUndefined()) {
            bool isOfOriginal = moduleMock && Bun::hasDefaultOfOriginal(globalObject, moduleMock, defaultValue);
            RETURN_IF_EXCEPTION(scope, {});
            if (!isOfOriginal)
                return defaultValue;
        }
    }
    return moduleMock ? object : JSValue();
}

template<bool allowPromise>
static JSValue handleVirtualModuleResult(
    Zig::GlobalObject* globalObject,
    JSValue virtualModuleResult,
    ErrorableResolvedSource* res,
    BunString* specifier,
    BunString* referrer,
    const ModuleFetch& fetch,
    bool wasModuleMock = false,
    JSCommonJSModule* commonJSModule = nullptr)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSObject* moduleMock = wasModuleMock ? virtualModuleResult.getObject() : nullptr;
    if (wasModuleMock) {
        if (commonJSModule && Bun::canRequireOriginalOfModuleMock(globalObject, moduleMock)) {
            // As in Vitest. Otherwise require() of a mock with a pending factory throws below.
            JSValue exports = Bun::requireOriginalOfModuleMock(globalObject, moduleMock);
            RETURN_IF_EXCEPTION(scope, {});
            commonJSModule->setExportsObject(exports);
            commonJSModule->hasEvaluated = true;
            // Left in the require map, it would hide the mock from require() once the factory has settled.
            JSC__JSMap__remove(requireMapOf(globalObject, commonJSModule->moduleGraph()), globalObject, JSValue::encode(commonJSModule->filename()));
            RETURN_IF_EXCEPTION(scope, {});
            return commonJSModule;
        }
        JSC::JSPromise* pending = Bun::runModuleMock(globalObject, moduleMock, specifier->toWTFString(BunString::ZeroCopy), !allowPromise || commonJSModule);
        RETURN_IF_EXCEPTION(scope, {});
        if (pending)
            virtualModuleResult = pending;
    }
    auto onLoadResult = handleOnLoadResult(globalObject, virtualModuleResult, specifier, fetch.typeAttribute, wasModuleMock);
    RETURN_IF_EXCEPTION(scope, {});

    const auto reject = [&](JSC::JSValue exception) -> JSValue {
        if constexpr (allowPromise) {
            return rejectedInternalPromise(globalObject, exception);
        } else {
            throwException(globalObject, scope, exception);
            return exception;
        }
    };

    const auto rejectOrResolve = [&](JSValue code) -> JSValue {
        if (auto* exception = scope.exception()) {
            if constexpr (allowPromise) {
                TRY_CLEAR_EXCEPTION(scope, {});
                RELEASE_AND_RETURN(scope, rejectedInternalPromise(globalObject, exception));
            } else {
                return exception;
            }
        }

        res->success = true;

        if constexpr (allowPromise) {
            scope.release();
            return resolvedInternalPromise(globalObject, code);
        } else {
            return code;
        }
    };

    switch (onLoadResult.type) {
    case OnLoadResultTypeCode: {
        if (JSC::isFeatureRemoved(Bun::Feature::RuntimeTranspiler)) [[unlikely]] {
            Bun__throwForRemovedFeature(globalObject, static_cast<uint16_t>(Bun::Feature::RuntimeTranspiler));
            return rejectOrResolve({});
        }
        if (commonJSModule)
            RELEASE_AND_RETURN(scope, fetchCommonJSModuleNonBuiltin<false>(globalObject->bunVM(), vm, globalObject, specifier, fetch.specifierJS, referrer, fetch.typeAttribute, res, commonJSModule, specifier->toWTFString(BunString::ZeroCopy), BunLoaderTypeNone, scope, &onLoadResult.value.sourceText));
        RELEASE_AND_RETURN(scope, fetchESMSourceCode<allowPromise>(globalObject, fetch.graph, fetch.specifierJS, res, specifier, referrer, fetch.typeAttribute, false, &onLoadResult.value.sourceText));
    }
    case OnLoadResultTypeError: {
        RELEASE_AND_RETURN(scope, reject(onLoadResult.value.error));
    }

    case OnLoadResultTypeObject: {
        JSC::JSObject* object = onLoadResult.value.object.getObject();
        JSC::JSObject* exportsObject = wasModuleMock ? Bun::resultOfModuleMock(object) : object;
        if (commonJSModule && exportsObject) {
            JSValue exports = commonJSExportsOfObjectModule(globalObject, exportsObject, wasModuleMock ? object : nullptr);
            if (scope.exception()) [[unlikely]] {
                return rejectOrResolve({});
            }
            if (exports) {
                commonJSModule->setExportsObject(exports);
                commonJSModule->hasEvaluated = true;
                return commonJSModule;
            }
        }

        if (wasModuleMock) {
            JSSourceCode* source = Bun::sourceCodeOfModuleMock(globalObject, object, specifier->toWTFString(), fetch.typeAttribute ? fetch.typeAttribute->toWTFString() : String());
            RELEASE_AND_RETURN(scope, rejectOrResolve(source));
        }

        RELEASE_AND_RETURN(scope, rejectOrResolve(createObjectModuleSourceCode(vm, object, specifier->toWTFString(BunString::ZeroCopy))));
    }

    case OnLoadResultTypePromise: {
        JSC::JSPromise* promise = uncheckedDowncast<JSC::JSPromise>(onLoadResult.value.promise);
        // require() can't wait, so fetchCommonJSModule() throws when it gets a pending promise back.
        if (commonJSModule && !wasModuleMock && promise->status() == JSPromise::Status::Pending)
            return promise;
        JSFunction* performPromiseThenFunction = globalObject->performPromiseThenFunction();
        auto callData = JSC::getCallData(performPromiseThenFunction);
        ASSERT(callData.type != CallData::Type::None);
        auto specifierString = specifier->toWTFString(BunString::ZeroCopy);
        auto referrerString = referrer->toWTFString(BunString::ZeroCopy);
        PendingVirtualModuleResult* pendingModule = PendingVirtualModuleResult::create(globalObject, specifierString, referrerString);
        JSC::JSPromise* internalPromise = pendingModule->internalPromise();
        if (moduleMock)
            pendingModule->internalField(PendingVirtualModuleResult::ModuleMock).set(vm, pendingModule, moduleMock);
        if (fetch.typeAttribute)
            pendingModule->internalField(PendingVirtualModuleResult::TypeAttribute).set(vm, pendingModule, jsString(vm, fetch.typeAttribute->toWTFString().releaseImpl()));
        if (fetch.graph)
            pendingModule->internalField(PendingVirtualModuleResult::ModuleGraph).set(vm, pendingModule, fetch.graph);
        if (fetch.onLoad.path) {
            waitForOnLoad(globalObject, pendingModule, promise, fetch.onLoad);
            RETURN_IF_EXCEPTION(scope, {});
            return internalPromise;
        }
        MarkedArgumentBuffer arguments;
        arguments.append(promise);
        arguments.append(globalObject->thenable(jsFunctionOnLoadObjectResultResolve));
        arguments.append(globalObject->thenable(jsFunctionOnLoadObjectResultReject));
        arguments.append(jsUndefined());
        arguments.append(pendingModule);
        ASSERT(!arguments.hasOverflowed());
        JSC::profiledCall(globalObject, ProfilingReason::Microtask, performPromiseThenFunction, callData, jsUndefined(), arguments);
        RETURN_IF_EXCEPTION(scope, {});
        return internalPromise;
    }
    default: {
        __builtin_unreachable();
    }
    }
}

extern "C" void Bun__onFulfillAsyncModule(
    Zig::GlobalObject* globalObject,
    JSC::EncodedJSValue encodedPromiseValue,
    JSC::EncodedJSValue encodedModuleLoader,
    ErrorableResolvedSource* res,
    const BunString* specifier,
    const BunString* referrer)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSPromise* promise = uncheckedDowncast<JSC::JSPromise>(JSC::JSValue::decode(encodedPromiseValue));
    // The loader that fetched: a Bun.ModuleGraph's, or (empty) the global object's.
    JSValue moduleLoader = JSC::JSValue::decode(encodedModuleLoader);
    Bun::JSModuleGraph* graph = moduleLoader ? Bun::moduleGraphOfLoader(globalObject, uncheckedDowncast<JSC::JSModuleLoader>(moduleLoader)) : nullptr;

    if (!res->success) {
        RELEASE_AND_RETURN(scope, promise->reject(vm, JSValue::decode(res->result.err)));
    }

    auto* specifierValue = Bun::toJS(globalObject, *specifier);
    RETURN_IF_EXCEPTION(scope, );

    // The new C++ module loader does not create a registry entry until *after*
    // this fetch promise resolves (provideFetch runs inside the
    // ModuleLoadTopSettled microtask). Two concurrent dynamic imports of the
    // same key therefore each get their own embedder fetch promise, and the
    // loser of that race must still resolve so its loadModule chain can reach
    // the (idempotent) provideFetch and reuse the already-loaded record.
    // The old #6946/#12910 short-circuit was for the JS loader's *shared*
    // entry.fetch promise; under the new loader returning here would strand
    // the loser's promise pending forever.
    //
    // FIXME(module-loader): the loser still re-transpiled the file. The right
    // fix is for JSModuleLoader::loadModule to ensureRegistered() *before*
    // calling fetch so concurrent importers share the entry's fetchPromise
    // instead of each round-tripping through the embedder.

    if (res->result.value.isCommonJSModule) {
        auto created = Bun::createCommonJSModule(globalObject, graph, specifierValue, res->result.value);
        EXCEPTION_ASSERT(created.has_value() == !scope.exception());
        if (created.has_value()) {
            JSSourceCode* code = JSSourceCode::create(vm, WTF::move(created.value()));
            promise->fulfill(vm, code);
            scope.assertNoExceptionExceptTermination();
        } else {
            auto* exception = scope.exception();
            if (!vm.isTerminationException(exception)) {
                (void)scope.tryClearException();
                promise->reject(vm, exception);
                scope.assertNoExceptionExceptTermination();
            }
        }
    } else {
        auto provider = Zig::SourceProvider::create(globalObject, res->result.value);
        if (Bun::IsolatedModuleCache::canUse(vm, globalObject->bunVM())) {
            auto key = specifier->toWTFString(BunString::ZeroCopy);
            Bun::IsolatedModuleCache::insertIfAbsent(vm, key, provider.get());
            Bun::IsolatedModuleCache::didLoadInGraph(globalObject, graph, key);
        }
        promise->fulfill(vm, JSC::JSSourceCode::create(vm, JSC::SourceCode(WTF::move(provider))));
        scope.assertNoExceptionExceptTermination();
    }
}

BuiltinModule fetchBuiltinModuleWithoutResolution(
    Zig::GlobalObject* globalObject,
    const BunString* specifier,
    ErrorableResolvedSource* res)
{
    using Kind = BuiltinModule::Kind;
    void* bunVM = globalObject->bunVM();
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    BunString original;
    if (globalObject->onLoadPlugins.hasVirtualModules() && isBunTest) [[unlikely]] {
        // The file of a running factory gets this key for the builtin that it mocks.
        if (auto builtin = Bun::builtinModuleOfOriginalKey(specifier->toWTFString(BunString::ZeroCopy))) {
            original = Bun::toStringView(*builtin);
            specifier = &original;
        } else if (JSValue moduleMock = Bun::findModuleMock(globalObject, specifier); moduleMock && !Bun::hasModuleMockUnsettledAsyncFactory(moduleMock.getObject())) {
            JSC::JSPromise* pending = Bun::runModuleMock(globalObject, moduleMock.getObject(), specifier->toWTFString(BunString::ZeroCopy), true);
            RETURN_IF_EXCEPTION(scope, {});
            JSC::JSObject* result = pending ? nullptr : Bun::resultOfModuleMock(moduleMock.getObject());
            if (!result) {
                JSC::throwException(globalObject, scope, createAsyncModuleRequiredError(globalObject, specifier->toWTFString(BunString::ZeroCopy)));
                return {};
            }
            JSValue exports = commonJSExportsOfObjectModule(globalObject, result, moduleMock.getObject());
            RETURN_IF_EXCEPTION(scope, {});
            return { Kind::Exports, exports };
        }
    }
    if (Bun__fetchBuiltinModule(bunVM, globalObject, specifier, true, res)) {
        if (!res->success) [[unlikely]] {
            throwException(scope, res->result.err, globalObject);
            RELEASE_AND_RETURN(scope, {});
        }

        auto tag = res->result.value.tag;
        switch (tag) {
        // require("bun")
        case SyntheticModuleType::BunObject: {
            return { Kind::Exports, globalObject->bunObject() };
        }
        // require("module"), require("node:module")
        case SyntheticModuleType::NodeModule: {
            return { Kind::Exports, globalObject->m_nodeModuleConstructor.getInitializedOnMainThread(globalObject) };
        }
        // require("process"), require("node:process")
        case SyntheticModuleType::NodeProcess: {
            return { Kind::Exports, globalObject->processObject() };
        }

        case SyntheticModuleType::ESM: {
            return { Kind::Source };
        }

        // A text file embedded by `bun build --compile`: the string is `module.exports`.
        case SyntheticModuleType::ExportDefaultObject: {
            return { Kind::Exports, JSC::JSValue::decode(res->result.value.jsvalue_for_export) };
        }

        default: {
            if (tag & SyntheticModuleType::InternalModuleRegistryFlag) {
                constexpr auto mask = (SyntheticModuleType::InternalModuleRegistryFlag - 1);
                auto result = DeclaredModuleLoad::requireNamedAtRunTime(globalObject, static_cast<InternalModuleRegistry::Field>(tag & mask), ErrorCode::MODULE_NOT_FOUND);
                RETURN_IF_EXCEPTION(scope, {});
                return { Kind::Exports, result };
            }
            return { Kind::Source };
        }
        }
    }
    return {};
}

JSValue loadedBuiltinModule(Zig::GlobalObject* globalObject, const BunString& specifier)
{
    ErrorableResolvedSource res;
    if (!Bun__resolveAndFetchBuiltinModule(&specifier, &res))
        return {};
    auto tag = res.result.value.tag;
    // As in resolveAndFetchBuiltinModule(): the registry doesn't have these.
    if (tag == SyntheticModuleType::BunObject)
        return globalObject->bunObject();
    if (tag == SyntheticModuleType::NodeModule)
        return globalObject->m_nodeModuleConstructor.getInitializedOnMainThread(globalObject);
    if (tag == SyntheticModuleType::NodeProcess)
        return globalObject->processObject();
    if (!(tag & SyntheticModuleType::InternalModuleRegistryFlag))
        return {};
    constexpr auto mask = (SyntheticModuleType::InternalModuleRegistryFlag - 1);
    return globalObject->internalModuleRegistry()->internalField(static_cast<InternalModuleRegistry::Field>(tag & mask)).get();
}

JSValue resolveAndFetchBuiltinModule(
    Zig::GlobalObject* globalObject,
    const BunString* specifier)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    ErrorableResolvedSource res;
    if (Bun__resolveAndFetchBuiltinModule(specifier, &res)) {
        ASSERT(res.success);

        auto tag = res.result.value.tag;
        switch (tag) {
        // require("bun")
        case SyntheticModuleType::BunObject: {
            return globalObject->bunObject();
        }
        // require("module"), require("node:module")
        case SyntheticModuleType::NodeModule: {
            return globalObject->m_nodeModuleConstructor.getInitializedOnMainThread(globalObject);
        }
        // require("process"), require("node:process")
        case SyntheticModuleType::NodeProcess: {
            return globalObject->processObject();
        }

        case SyntheticModuleType::ESM: {
            return {};
        }

        default: {
            if (tag & SyntheticModuleType::InternalModuleRegistryFlag) {
                constexpr auto mask = (SyntheticModuleType::InternalModuleRegistryFlag - 1);
                auto result = DeclaredModuleLoad::requireNamedAtRunTime(globalObject, static_cast<InternalModuleRegistry::Field>(tag & mask), ErrorCode::MODULE_NOT_FOUND);
                RETURN_IF_EXCEPTION(scope, {});
                return result;
            }

            return {};
        }
        }
    }
    return {};
}

void evaluateCommonJSCustomExtension(
    Zig::GlobalObject* globalObject,
    JSCommonJSModule* target,
    String filename,
    JSValue filenameValue,
    JSValue extension)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!extension) {
        throwTypeError(globalObject, scope, makeString("require.extension is not a function"_s).impl());
        return;
    }
    JSC::CallData callData = JSC::getCallData(extension.asCell());
    if (callData.type == JSC::CallData::Type::None) {
        throwTypeError(globalObject, scope, makeString("require.extension is not a function"_s).impl());
        return;
    }
    MarkedArgumentBuffer arguments;
    arguments.append(target);
    arguments.append(filenameValue);
    JSC::profiledCall(globalObject, ProfilingReason::API, extension, callData, target, arguments);
    RETURN_IF_EXCEPTION(scope, );
}

// JSCommonJSModule::evaluate(ResolvedSource&) would cache plugin contents as the file's own source, so make and cache the provider here.
static RefPtr<JSC::SourceProvider> commonJSProviderOfPluginContents(Zig::GlobalObject* globalObject, const String& key, const BunString* typeAttribute, const CodeString* pluginContents, ResolvedSource& source)
{
    if (!pluginContents || globalObject->hasOverriddenModuleWrapper)
        return nullptr;
    auto provider = Zig::SourceProvider::create(globalObject, source, JSC::SourceProviderSourceType::Program);
    if (Bun::IsolatedModuleCache::canUse(globalObject->vm(), globalObject->bunVM(), typeAttribute))
        Bun::IsolatedModuleCache::insert(globalObject->vm(), key, provider.get(), pluginContents);
    return RefPtr<JSC::SourceProvider>(WTF::move(provider));
}

static JSValue requireFromIsolatedModuleCache(Zig::GlobalObject* globalObject, JSC::JSModuleLoader* loader, JSCommonJSModule* target, const String& key, const BunString* typeAttribute, const CodeString* pluginContents)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!Bun::IsolatedModuleCache::canUse(vm, globalObject->bunVM(), typeAttribute))
        return {};
    auto* cached = Bun::IsolatedModuleCache::lookup(vm, key, pluginContents);
    if (!cached)
        return {};
    Bun::IsolatedModuleCache::didLoadInGraph(globalObject, target->moduleGraph(), key);
    if (cached->sourceType() == JSC::SourceProviderSourceType::Program) {
        // The wrapper override only affects CJS evaluation; if it's
        // active, re-transpile so the override can run.
        if (globalObject->hasOverriddenModuleWrapper)
            return {};
        bool ignoresESModuleAnnotation = cached->m_tag == ResolvedSourceTagPackageJSONTypeModule;
        if (pluginContents && !typeAttribute)
            globalObject->onLoadPlugins.addRequiredModule(target, Ref(*cached), ignoresESModuleAnnotation);
        target->evaluate(globalObject, Ref(*cached), ignoresESModuleAnnotation);
        RETURN_IF_EXCEPTION(scope, {});
        return target;
    }
    JSC::VM::SynchronousModuleQueue queue;
    queue.prev = vm.m_synchronousModuleQueue;
    vm.m_synchronousModuleQueue = &queue;
    loader->provideFetch(globalObject, JSC::Identifier::fromString(vm, key), JSC::ScriptFetchParameters::Type::JavaScript, JSC::SourceCode(Ref(*cached)));
    if (!scope.exception()) JSC::JSModuleLoader::drainSynchronousModuleQueue(globalObject);
    vm.m_synchronousModuleQueue = queue.prev;
    RETURN_IF_EXCEPTION(scope, {});
    return jsNumber(-1);
}

extern "C" JSC::EncodedJSValue Bun__VM__inFlightEntryPointException(void*, JSC::EncodedJSValue specifier);

static bool hasAlreadyLoadedESMVersionSoWeShouldntTranspileItTwice(JSC::VM& vm, JSC::JSModuleLoader* loader, const String& specifier)
{
    auto* entry = loader->registryEntry(JSC::Identifier::fromString(vm, specifier));
    if (entry && entry->isRequestedAtSourcePhaseOnly() && !entry->record()) [[unlikely]]
        return false;
    return entry && entry->status() >= JSC::ModuleRegistryEntry::Status::Fetched;
}

static JSValue requireVirtualModule(
    Zig::GlobalObject* globalObject,
    JSC::ThrowScope& scope,
    JSC::JSModuleLoader* loader,
    JSCommonJSModule* target,
    JSValue virtualModuleResult,
    ErrorableResolvedSource* res,
    BunString* specifier,
    const String& specifierWtfString,
    BunString* referrer,
    const ModuleFetch& fetch,
    bool wasModuleMock)
{
    auto& vm = JSC::getVM(globalObject);
    JSValue promiseOrCommonJSModule = handleVirtualModuleResult<true>(globalObject, virtualModuleResult, res, specifier, referrer, fetch, wasModuleMock, target);
    RETURN_IF_EXCEPTION(scope, {});

    // If we assigned module.exports to the virtual module, or gave the loader its source, we're done here.
    if (promiseOrCommonJSModule == target || promiseOrCommonJSModule.isNumber()) {
        RELEASE_AND_RETURN(scope, promiseOrCommonJSModule);
    }
    JSPromise* promise = uncheckedDowncast<JSPromise>(promiseOrCommonJSModule);
    switch (promise->status()) {
    case JSPromise::Status::Rejected: {
        promise->markAsHandled();
        JSC::throwException(globalObject, scope, promise->result());
        RELEASE_AND_RETURN(scope, JSValue {});
    }
    case JSPromise::Status::Pending:
        break;
    case JSPromise::Status::Fulfilled: {
        if (!res->success) {
            throwException(scope, res->result.err, globalObject);
            RELEASE_AND_RETURN(scope, {});
        }
        auto* jsSourceCode = dynamicDowncast<JSSourceCode>(promise->result());
        if (!jsSourceCode) [[unlikely]]
            break;
        JSC::VM::SynchronousModuleQueue queue;
        queue.prev = vm.m_synchronousModuleQueue;
        vm.m_synchronousModuleQueue = &queue;
        loader->provideFetch(globalObject, JSC::Identifier::fromString(vm, specifierWtfString), JSC::ScriptFetchParameters::Type::JavaScript, jsSourceCode);
        if (!scope.exception()) JSC::JSModuleLoader::drainSynchronousModuleQueue(globalObject);
        vm.m_synchronousModuleQueue = queue.prev;
        RETURN_IF_EXCEPTION(scope, {});
        RELEASE_AND_RETURN(scope, jsNumber(-1));
    }
    }
    JSC::throwException(globalObject, scope, createAsyncModuleRequiredError(globalObject, specifierWtfString));
    RELEASE_AND_RETURN(scope, JSValue {});
}

JSValue fetchCommonJSModule(
    Zig::GlobalObject* globalObject,
    JSCommonJSModule* target,
    JSValue specifierValue,
    String specifierWtfString,
    BunString* referrer,
    BunString* typeAttribute)
{
    void* bunVM = globalObject->bunVM();
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    ErrorableResolvedSource resValue;
    ErrorableResolvedSource* res = &resValue;
    // An ES module reached from here is loaded by the requiring module's loader.
    JSC::JSModuleLoader* loader = Bun::moduleLoaderOf(globalObject, scope, target->moduleGraph());
    RETURN_IF_EXCEPTION(scope, {});

    if (Bun::hasCompiledModules() && !target->moduleGraph()) [[unlikely]] {
        String requesterPath = Bun::requesterForRequire(target, referrer ? referrer->toWTFString(BunString::ZeroCopy) : String());
        JSC::AOT::ModuleRequesterScope requesterScope(globalObject, requesterPath);
        bool hasRun = requireCompiledModule(globalObject, target, specifierWtfString, !!typeAttribute);
        RETURN_IF_EXCEPTION(scope, {});
        if (hasRun)
            RELEASE_AND_RETURN(scope, target);
    }

    BunString specifier = Bun::toString(specifierWtfString);

    if (Bun__reportsDependencies) [[unlikely]]
        Bun__reportDependency(&specifier);

    if (globalObject->moduleHooks()) [[unlikely]] {
        JSValue loaded = loadRequireWithHooks(globalObject, specifierValue, false);
        RETURN_IF_EXCEPTION(scope, {});
        if (loaded) {
            EnsureStillAliveScope keepSourceAlive(loaded);
            CodeString code = getLoadResultCode(globalObject, loaded);
            RETURN_IF_EXCEPTION(scope, {});
            return fetchCommonJSModuleNonBuiltin<false>(bunVM, vm, globalObject, &specifier, specifierValue, referrer, typeAttribute, res, target, specifierWtfString, BunLoaderTypeNone, scope, &code);
        }
    }

    bool wasModuleMock = false;
    BunPlugin::OnLoad::Matches onLoad;
    onLoad.loader = typeAttribute ? nullptr : loader;
    const ModuleFetch fetch { target->moduleGraph(), specifierValue.isString() ? asString(specifierValue) : nullptr, typeAttribute, onLoad };

    // When "bun test" is enabled, allow users to override builtin modules
    // This is important for being able to trivially mock things like the filesystem.
    if (isBunTest) {
        JSC::JSValue virtualModuleResult = Bun::runVirtualModule(globalObject, &specifier, wasModuleMock, onLoad);
        RETURN_IF_EXCEPTION(scope, {});
        if (virtualModuleResult)
            return requireVirtualModule(globalObject, scope, loader, target, virtualModuleResult, res, &specifier, specifierWtfString, referrer, fetch, wasModuleMock);
    }

    // Not `specifier`: runVirtualModule() turns the key of a mocked builtin's original into the key of the mock.
    BunString requiredKey = Bun::toString(specifierWtfString);
    auto builtin = fetchBuiltinModuleWithoutResolution(globalObject, &requiredKey, res);
    RETURN_IF_EXCEPTION(scope, {});
    switch (builtin.kind) {
    case BuiltinModule::Kind::Source: {
        // A file embedded in a standalone executable is served by the builtin probe.
        // A CommonJS one is evaluated right here like any require()d CJS file (the
        // module loader path would find `target` already in the require map and
        // never give it its source); only ES modules go through the loader, which
        // fetches its own copy — this one is released with `res`.
        if (res->result.value.isCommonJSModule) {
            target->evaluate(globalObject, specifierWtfString, res->result.value);
            RETURN_IF_EXCEPTION(scope, {});
            RELEASE_AND_RETURN(scope, target);
        }
        RELEASE_AND_RETURN(scope, jsNumber(-1));
    }
    case BuiltinModule::Kind::Exports: {
        target->setExportsObject(builtin.exports);
        target->hasEvaluated = true;
        RELEASE_AND_RETURN(scope, target);
    }
    case BuiltinModule::Kind::None:
        break;
    }

    // When "bun test" is NOT enabled, disable users from overriding builtin modules
    if (!isBunTest) {
        JSC::JSValue virtualModuleResult = Bun::runVirtualModule(globalObject, &specifier, wasModuleMock, onLoad);
        RETURN_IF_EXCEPTION(scope, {});
        if (virtualModuleResult)
            return requireVirtualModule(globalObject, scope, loader, target, virtualModuleResult, res, &specifier, specifierWtfString, referrer, fetch, wasModuleMock);
    }

    if (hasAlreadyLoadedESMVersionSoWeShouldntTranspileItTwice(vm, loader, specifierWtfString)) {
        RELEASE_AND_RETURN(scope, jsNumber(-1));
    }

    if (JSValue thrown = JSValue::decode(Bun__VM__inFlightEntryPointException(bunVM, JSValue::encode(specifierValue)))) [[unlikely]] {
        scope.throwException(globalObject, uncheckedDowncast<JSC::Exception>(thrown.asCell()));
        return {};
    }
    RETURN_IF_EXCEPTION(scope, {});

    JSValue cached = requireFromIsolatedModuleCache(globalObject, loader, target, specifierWtfString, typeAttribute, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    if (cached)
        return cached;

    return fetchCommonJSModuleNonBuiltin<false>(bunVM, vm, globalObject, &specifier, specifierValue, referrer, typeAttribute, res, target, specifierWtfString, BunLoaderTypeNone, scope);
}

template<bool isExtension>
JSValue fetchCommonJSModuleNonBuiltin(
    void* bunVM,
    JSC::VM& vm,
    Zig::GlobalObject* globalObject,
    BunString* specifier,
    JSC::JSValue specifierValue,
    BunString* referrer,
    BunString* typeAttribute,
    ErrorableResolvedSource* res,
    JSCommonJSModule* target,
    String specifierWtfString,
    BunLoaderType forceLoaderType,
    JSC::ThrowScope& scope,
    const CodeString* pluginContents)
{
    JSC::JSModuleLoader* loader = Bun::moduleLoaderOf(globalObject, scope, target->moduleGraph());
    RETURN_IF_EXCEPTION(scope, {});
    CodeString codeFromHooks;
    if (isExtension && globalObject->moduleHooks()) [[unlikely]] {
        JSValue loaded = loadRequireWithHooks(globalObject, specifierValue, true);
        RETURN_IF_EXCEPTION(scope, {});
        if (loaded) {
            codeFromHooks = getLoadResultCode(globalObject, loaded);
            RETURN_IF_EXCEPTION(scope, {});
            pluginContents = &codeFromHooks;
        }
    }
    if (pluginContents) {
        // The engine refuses what it parses as JavaScript. With a loader of data, the text becomes a module without that.
        THROW_AND_RETURN_IF_CODE_GENERATION_FROM_STRINGS_IS_STRICT(globalObject, scope, {});
        if (hasAlreadyLoadedESMVersionSoWeShouldntTranspileItTwice(vm, loader, specifierWtfString))
            RELEASE_AND_RETURN(scope, jsNumber(-1));
        JSValue cached = requireFromIsolatedModuleCache(globalObject, loader, target, specifierWtfString, typeAttribute, pluginContents);
        RETURN_IF_EXCEPTION(scope, {});
        if (cached)
            return cached;
        JSC::callRemovable<Bun::Feature::RuntimeTranspiler, JSC::RemovedFeatureStub::Abort, Bun__transpileVirtualModule>(globalObject, specifier, referrer, &pluginContents->string, pluginContents->loader, pluginContents->moduleType, res);
    } else {
        Bun__transpileFile(bunVM, globalObject, specifier, referrer, typeAttribute, res, false, !isExtension, forceLoaderType);
    }
    if (res->success && res->result.value.isCommonJSModule) {
        if constexpr (isExtension) {
            target->evaluateWithPotentiallyOverriddenCompile(globalObject, specifierWtfString, specifierValue, res->result.value);
        } else if (auto provider = commonJSProviderOfPluginContents(globalObject, specifierWtfString, typeAttribute, pluginContents, res->result.value)) {
            bool ignoresESModuleAnnotation = res->result.value.tag == ResolvedSourceTagPackageJSONTypeModule;
            if (!typeAttribute)
                globalObject->onLoadPlugins.addRequiredModule(target, Ref(*provider), ignoresESModuleAnnotation);
            target->evaluate(globalObject, provider.releaseNonNull(), ignoresESModuleAnnotation);
        } else {
            target->evaluate(globalObject, specifierWtfString, res->result.value);
        }
        RETURN_IF_EXCEPTION(scope, {});
        RELEASE_AND_RETURN(scope, target);
    }

    if (!res->success) {
        throwException(scope, res->result.err, globalObject);
        RELEASE_AND_RETURN(scope, {});
    }

    // The JSONForObjectLoader tag is source code returned from Bun that needs
    // to go through the JSON parser in JSC.
    //
    // We don't use JSON.parse directly in JS because we want the top-level keys of the JSON
    // object to be accessible as named imports.
    //
    // We don't use Bun's JSON parser because JSON.parse is faster and
    // handles stack overflow better.
    //
    // When parsing tsconfig.*.json or jsconfig.*.json, we go through Bun's JSON
    // parser instead to support comments and trailing commas.
    if (res->result.value.tag == SyntheticModuleType::JSONForObjectLoader) {
        WTF::String jsonSource = res->result.value.source_code.toWTFString(BunString::NonNull);
        JSC::JSValue value = parseJSONModule(globalObject, jsonSource);
        if (auto* exception = scope.exception()) [[unlikely]] {
            addJSONFilePathToError(vm, exception->value(), specifierWtfString);
            return {};
        }

        target->putDirect(vm, WebCore::clientData(vm)->builtinNames().exportsPublicName(), value, 0);
        target->hasEvaluated = true;
        target->holdsDataOfTypedRequire = !!typeAttribute;
        RELEASE_AND_RETURN(scope, target);

    }
    // TOML and JSONC may go through here
    else if (res->result.value.tag == SyntheticModuleType::ExportsObject || res->result.value.tag == SyntheticModuleType::ExportDefaultObject) {
        JSC::JSValue value = JSC::JSValue::decode(res->result.value.jsvalue_for_export);
        if (!value) {
            JSC::throwException(globalObject, scope, JSC::createSyntaxError(globalObject, "Failed to parse Object"_s));
            RELEASE_AND_RETURN(scope, {});
        }

        target->putDirect(vm, WebCore::clientData(vm)->builtinNames().exportsPublicName(), value, 0);
        target->hasEvaluated = true;
        target->holdsDataOfTypedRequire = !!typeAttribute;
        RELEASE_AND_RETURN(scope, target);
    } else if (res->result.value.tag == SyntheticModuleType::CommonJSCustomExtension) {
        if constexpr (isExtension) {
            ASSERT_NOT_REACHED();
            JSC::throwException(globalObject, scope, JSC::createSyntaxError(globalObject, "Recursive extension. This is a bug in Bun"_s));
            RELEASE_AND_RETURN(scope, {});
        }
        evaluateCommonJSCustomExtension(globalObject, target, specifierWtfString, specifierValue, JSC::JSValue::decode(res->result.value.cjsCustomExtension));
        RETURN_IF_EXCEPTION(scope, {});
        RELEASE_AND_RETURN(scope, target);
    }

    if (res->result.value.tag == SyntheticModuleType::ExportDefaultOnly) {
        JSC::JSValue value = JSC::JSValue::decode(res->result.value.jsvalue_for_export);
        auto* source = createJSValueExportDefaultOnlySourceCode(globalObject, value, String(specifierWtfString));
        JSC::VM::SynchronousModuleQueue queue;
        queue.prev = vm.m_synchronousModuleQueue;
        vm.m_synchronousModuleQueue = &queue;
        loader->provideFetch(globalObject, JSC::Identifier::fromString(vm, specifierWtfString), JSC::ScriptFetchParameters::Type::JavaScript, source);
        if (!scope.exception())
            JSC::JSModuleLoader::drainSynchronousModuleQueue(globalObject);
        vm.m_synchronousModuleQueue = queue.prev;
        RETURN_IF_EXCEPTION(scope, {});
        RELEASE_AND_RETURN(scope, jsNumber(-1));
    }

    auto&& provider = Zig::SourceProvider::create(globalObject, res->result.value);
    if (Bun::IsolatedModuleCache::canUse(vm, bunVM, typeAttribute)) {
        Bun::IsolatedModuleCache::insertIfAbsent(vm, specifierWtfString, provider.get(), pluginContents);
        Bun::IsolatedModuleCache::didLoadInGraph(globalObject, target->moduleGraph(), specifierWtfString);
    }
    // provideFetch() now drives the C++ loader pipeline (parse -> module record)
    // via internal microtasks. We're about to hand this entry to require(esm)'s
    // synchronous load path, so run those reactions through the loader's
    // private queue instead of leaving them on the user microtask queue we're
    // currently inside of.
    {
        JSC::VM::SynchronousModuleQueue queue;
        queue.prev = vm.m_synchronousModuleQueue;
        vm.m_synchronousModuleQueue = &queue;
        loader->provideFetch(globalObject, JSC::Identifier::fromString(vm, specifierWtfString), JSC::ScriptFetchParameters::Type::JavaScript, JSC::SourceCode(provider));
        if (!scope.exception()) JSC::JSModuleLoader::drainSynchronousModuleQueue(globalObject);
        vm.m_synchronousModuleQueue = queue.prev;
    }
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, jsNumber(-1));
}

extern "C" JSC::JSPromise* JSC__JSModuleLoader__resolveAndLoadAndEvaluateModule(JSC::JSGlobalObject* globalObject, const BunString* specifier)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    defaultGlobalObject(globalObject)->dropAsyncContextAtEventLoop();
    if (auto* graph = Bun::testFileModuleGraph(defaultGlobalObject(globalObject))) {
        auto* promise = graph->import(defaultGlobalObject(globalObject), jsString(vm, specifier->toWTFString().releaseImpl()));
        EXCEPTION_ASSERT(!!promise == !scope.exception());
        // The caller reports a failed load, so keep the rejection tracker from reporting it too.
        if (promise)
            promise->markAsHandled();
        return promise;
    }
    auto key = globalObject->moduleLoader()->resolve(globalObject, JSC::Identifier::fromString(vm, specifier->toWTFString()), {}, nullptr, /* useImportMap */ true);
    if (scope.exception()) [[unlikely]]
        return nullptr;

    auto* promise = JSC::loadAndEvaluateModule(globalObject, key.string(), nullptr, nullptr);
    EXCEPTION_ASSERT(!!promise == !scope.exception());
    defaultGlobalObject(globalObject)->dropAsyncContextAtEventLoop();
    if (auto* exception = scope.exception()) [[unlikely]] {
        if (!scope.tryClearException())
            return nullptr;
        promise = JSC::JSPromise::create(vm, globalObject->promiseStructure());
        promise->rejectAsHandled(vm, exception);
    }
    return promise;
}

// Explicit instantiations of fetchCommonJSModuleNonBuiltin
template JSValue fetchCommonJSModuleNonBuiltin<true>(
    void* bunVM,
    JSC::VM& vm,
    Zig::GlobalObject* globalObject,
    BunString* specifier,
    JSC::JSValue specifierValue,
    BunString* referrer,
    BunString* typeAttribute,
    ErrorableResolvedSource* res,
    JSCommonJSModule* target,
    String specifierWtfString,
    BunLoaderType forceLoaderType,
    JSC::ThrowScope& scope,
    const CodeString* pluginContents);
template JSValue fetchCommonJSModuleNonBuiltin<false>(
    void* bunVM,
    JSC::VM& vm,
    Zig::GlobalObject* globalObject,
    BunString* specifier,
    JSC::JSValue specifierValue,
    BunString* referrer,
    BunString* typeAttribute,
    ErrorableResolvedSource* res,
    JSCommonJSModule* target,
    String specifierWtfString,
    BunLoaderType forceLoaderType,
    JSC::ThrowScope& scope,
    const CodeString* pluginContents);

extern "C" bool isBunTest;

template<SyntheticModuleType type, auto generator>
ALWAYS_INLINE auto guardedNativeModuleGenerator()
{
    constexpr auto mask = (SyntheticModuleType::InternalModuleRegistryFlag - 1);
    constexpr auto feature = InternalModuleRegistryConstants::moduleFeatures[type & mask];
    if constexpr (feature)
        return JSC::removableFunction<*feature, JSC::RemovedFeatureStub::Abort, generator>();
    else
        return generator;
}

template<SyntheticModuleType type>
ALWAYS_INLINE bool throwIfNativeModuleIsRemoved(Zig::GlobalObject* globalObject, ASCIILiteral specifier)
{
    constexpr auto mask = (SyntheticModuleType::InternalModuleRegistryFlag - 1);
    constexpr auto feature = InternalModuleRegistryConstants::moduleFeatures[type & mask];
    if constexpr (feature)
        return Bun__throwIfModuleIsRemoved(globalObject, static_cast<uint16_t>(*feature), specifier.characters(), specifier.length());
    else
        return false;
}

JSC::JSObject* appendNativeModuleExports(Zig::GlobalObject* globalObject, uint32_t registryID, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    const JSC::Identifier& moduleKey = JSC::Identifiers::emptyIdentifier();
    JSC::JSObject* deferredExportsSource = nullptr;

    switch (SyntheticModuleType::InternalModuleRegistryFlag | registryID) {
#define CASE(str, name)                                                                                                                             \
    case SyntheticModuleType::name:                                                                                                                 \
        if (throwIfNativeModuleIsRemoved<SyntheticModuleType::name>(globalObject, str)) [[unlikely]]                                                \
            return nullptr;                                                                                                                         \
        guardedNativeModuleGenerator<SyntheticModuleType::name, generateNativeModule_##name>()(globalObject, moduleKey, exportNames, exportValues); \
        break;
        BUN_FOREACH_ESM_NATIVE_MODULE(CASE)
#undef CASE

#define LAZY_CASE(str, name)                                                                                                                                                \
    case SyntheticModuleType::name:                                                                                                                                         \
        if (throwIfNativeModuleIsRemoved<SyntheticModuleType::name>(globalObject, str)) [[unlikely]]                                                                        \
            return nullptr;                                                                                                                                                 \
        deferredExportsSource = guardedNativeModuleGenerator<SyntheticModuleType::name, generateNativeModule_##name>()(globalObject, moduleKey, exportNames, exportValues); \
        break;
        BUN_FOREACH_LAZY_ESM_NATIVE_MODULE(LAZY_CASE)
#undef LAZY_CASE

    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    RETURN_IF_EXCEPTION(scope, nullptr);

    return deferredExportsSource;
}

// CommonJS files that import statements ask for run in the order of the statements, and one runs as soon as the loader has its source.
struct HeldCommonJSFile {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(HeldCommonJSFile);

    JSC::Strong<JSPromise> promise;
    JSC::Strong<Bun::JSModuleGraph> graph;
    JSC::Strong<JSString> key;
    Ref<JSC::SourceProvider> provider;
    bool ignoreESModuleAnnotation;
};

extern "C" bool Bun__waitsForOtherImports(void* bunVM, const BunString* key);
extern "C" void Bun__holdCommonJSFile(void* bunVM, HeldCommonJSFile*);

extern "C" void Bun__HeldCommonJSFile__destroy(HeldCommonJSFile* file)
{
    delete file;
}

extern "C" void Bun__HeldCommonJSFile__handToLoader(HeldCommonJSFile* file)
{
    auto* promise = file->promise.get();
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(promise->realm());
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto source = Bun::createCommonJSModule(globalObject, file->graph.get(), file->key.get(), file->provider.copyRef(), file->ignoreESModuleAnnotation);
    if (scope.exception()) [[unlikely]] {
        promise->rejectWithCaughtException(vm, scope);
        return;
    }
    scope.release();
    promise->fulfill(vm, JSSourceCode::create(vm, WTF::move(source.value())));
}

static bool waitsForOtherImports(Zig::GlobalObject* globalObject, const BunString& key)
{
    return !globalObject->hasOverriddenModuleWrapper && !globalObject->onLoadPlugins.hasVirtualModules() && !Bun::hasCompiledModules() && Bun__waitsForOtherImports(globalObject->bunVM(), &key);
}

static JSC::JSPromise* holdCommonJSFile(Zig::GlobalObject* globalObject, Bun::JSModuleGraph* graph, JSString* key, Ref<JSC::SourceProvider>&& provider, bool ignoreESModuleAnnotation)
{
    auto& vm = JSC::getVM(globalObject);
    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
    auto* file = new HeldCommonJSFile { { vm, promise }, { vm, graph }, { vm, key }, WTF::move(provider), ignoreESModuleAnnotation };
    Bun__holdCommonJSFile(globalObject->bunVM(), file);
    return promise;
}

template<bool allowPromise>
static JSValue fetchESMSourceCode(
    Zig::GlobalObject* globalObject,
    Bun::JSModuleGraph* graph,
    JSC::JSString* specifierJS,
    ErrorableResolvedSource* res,
    BunString* specifier,
    BunString* referrer,
    BunString* typeAttribute,
    bool onLoadDeclined,
    const CodeString* pluginContents)
{
    void* bunVM = globalObject->bunVM();
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    const auto reject = [&](JSC::JSValue exception) -> JSValue {
        if constexpr (allowPromise) {
            RELEASE_AND_RETURN(scope, rejectedInternalPromise(globalObject, exception));
        } else {
            throwException(globalObject, scope, exception);
            return {};
        }
    };

    const auto rejectOrResolve = [&](JSValue code) -> JSValue {
        if (auto* exception = scope.exception()) {
            if constexpr (!allowPromise) {
                scope.release();
                return {};
            }

            (void)scope.tryClearException();
            RELEASE_AND_RETURN(scope, rejectedInternalPromise(globalObject, exception));
        }

        if constexpr (allowPromise) {
            auto* ret = resolvedInternalPromise(globalObject, code);
            scope.release();
            return ret;
        } else {
            return code;
        }
    };

    if (Bun__reportsDependencies) [[unlikely]]
        Bun__reportDependency(specifier);

    bool wasModuleMock = false;
    BunPlugin::OnLoad::Matches onLoad;
    const ModuleFetch fetch { graph, specifierJS, typeAttribute, onLoad };
    const bool asksPlugins = !onLoadDeclined && !pluginContents;
    if (asksPlugins && !typeAttribute && (!globalObject->onLoadPlugins.isEmpty() || globalObject->onLoadPlugins.hasVirtualModules())) [[unlikely]] {
        onLoad.loader = Bun::moduleLoaderOf(globalObject, scope, graph);
        RETURN_IF_EXCEPTION(scope, {});
        onLoad.isForImport = true;
    }

    const auto handleAnswer = [&](JSValue answer) -> JSValue {
        if (!onLoad.requiredModule) [[likely]]
            RELEASE_AND_RETURN(scope, handleVirtualModuleResult<allowPromise>(globalObject, answer, res, specifier, referrer, fetch, wasModuleMock));
        auto& required = globalObject->onLoadPlugins.requiredModules.find(onLoad.requiredModule)->value;
        auto created = Bun::createCommonJSModule(globalObject, graph, specifierJS, Ref(*required.source), required.ignoresESModuleAnnotation);
        EXCEPTION_ASSERT(created.has_value() == !scope.exception());
        res->success = created.has_value();
        RELEASE_AND_RETURN(scope, rejectOrResolve(created ? JSValue(JSSourceCode::create(vm, WTF::move(created.value()))) : JSValue()));
    };

    // When "bun test" is enabled, allow users to override builtin modules
    // This is important for being able to trivially mock things like the filesystem.
    if (isBunTest && asksPlugins) {
        JSC::JSValue virtualModuleResult = Bun::runVirtualModule(globalObject, specifier, wasModuleMock, onLoad);
        RETURN_IF_EXCEPTION(scope, {});
        if (virtualModuleResult) {
            RELEASE_AND_RETURN(scope, handleAnswer(virtualModuleResult));
        }
    }

    if (!pluginContents && Bun__fetchBuiltinModule(bunVM, globalObject, specifier, false, res)) {
        if (!res->success) [[unlikely]] {
            throwException(scope, res->result.err, globalObject);
            auto* exception = scope.exception();
            (void)scope.tryClearException();
            RELEASE_AND_RETURN(scope, reject(exception));
        }

        // This can happen if it's a `bun build --compile`'d CommonJS file
        if (res->result.value.isCommonJSModule) {
            auto created = Bun::createCommonJSModule(globalObject, graph, specifierJS, res->result.value);
            EXCEPTION_ASSERT(created.has_value() == !scope.exception());
            if (created.has_value()) {
                RELEASE_AND_RETURN(scope, rejectOrResolve(JSSourceCode::create(vm, WTF::move(created.value()))));
            }

            if constexpr (allowPromise) {
                auto* exception = scope.exception();
                (void)scope.tryClearException();
                RELEASE_AND_RETURN(scope, rejectedInternalPromise(globalObject, exception));
            } else {
                scope.release();
                return {};
            }
        }

        auto moduleKey = specifier->toWTFString(BunString::ZeroCopy);

        // bun:wrap and a few other builtins return real JS source (not a
        // synthetic generator). Their providers are identical across globals,
        // so check the isolation cache before re-creating one.
        const bool useIsolationCacheForBuiltin = Bun::IsolatedModuleCache::canUse(vm, bunVM, typeAttribute);
        if (useIsolationCacheForBuiltin) {
            if (auto* cached = Bun::IsolatedModuleCache::lookup(vm, moduleKey)) {
                RELEASE_AND_RETURN(scope, rejectOrResolve(JSC::JSSourceCode::create(vm, JSC::SourceCode(Ref(*cached)))));
            }
        }

        auto tag = res->result.value.tag;
        switch (tag) {
        case SyntheticModuleType::ESM: {
            auto&& provider = Zig::SourceProvider::create(globalObject, res->result.value, JSC::SourceProviderSourceType::Module, true);
            if (useIsolationCacheForBuiltin)
                Bun::IsolatedModuleCache::insert(vm, moduleKey, provider.get());
            RELEASE_AND_RETURN(scope, rejectOrResolve(JSSourceCode::create(vm, JSC::SourceCode(provider))));
        }

#define CASE(str, name)                                                                                                                                                                                         \
    case (SyntheticModuleType::name): {                                                                                                                                                                         \
        auto source = JSC::SourceCode(JSC::SyntheticSourceProvider::create(guardedNativeModuleGenerator<SyntheticModuleType::name, generateNativeModule_##name>(), JSC::SourceOrigin(), WTF::move(moduleKey))); \
        RELEASE_AND_RETURN(scope, rejectOrResolve(JSSourceCode::create(vm, WTF::move(source))));                                                                                                                \
    }
            BUN_FOREACH_ESM_NATIVE_MODULE(CASE)
#undef CASE

#define LAZY_CASE(str, name)                                                                                                                                                                                                   \
    case (SyntheticModuleType::name): {                                                                                                                                                                                        \
        auto source = JSC::SourceCode(JSC::SyntheticSourceProvider::createWithLazyExports(guardedNativeModuleGenerator<SyntheticModuleType::name, generateNativeModule_##name>(), JSC::SourceOrigin(), WTF::move(moduleKey))); \
        RELEASE_AND_RETURN(scope, rejectOrResolve(JSSourceCode::create(vm, WTF::move(source))));                                                                                                                               \
    }
            BUN_FOREACH_LAZY_ESM_NATIVE_MODULE(LAZY_CASE)
#undef LAZY_CASE

        // A text file embedded by `bun build --compile`: the string is the default export.
        case SyntheticModuleType::ExportDefaultObject: {
            JSC::JSValue value = JSC::JSValue::decode(res->result.value.jsvalue_for_export);
            if (!value) {
                RELEASE_AND_RETURN(scope, reject(JSC::createSyntaxError(globalObject, "Failed to parse Object"_s)));
            }
            RELEASE_AND_RETURN(scope, rejectOrResolve(exportDefaultObjectSourceCode(vm, res->result.value, value, moduleKey)));
        }

        // CommonJS modules from src/js/*
        default: {
            if (tag & SyntheticModuleType::InternalModuleRegistryFlag) {
                constexpr auto mask = (SyntheticModuleType::InternalModuleRegistryFlag - 1);
                auto source = JSC::SourceCode(JSC::SyntheticSourceProvider::createWithLazyExports(generateInternalModuleSourceCode(globalObject, static_cast<InternalModuleRegistry::Field>(tag & mask)), JSC::SourceOrigin(URL(makeString("builtins://"_s, moduleKey).releaseImpl())), moduleKey));
                RELEASE_AND_RETURN(scope, rejectOrResolve(JSSourceCode::create(vm, WTF::move(source))));
            } else {
                auto&& provider = Zig::SourceProvider::create(globalObject, res->result.value, JSC::SourceProviderSourceType::Module, true);
                if (useIsolationCacheForBuiltin)
                    Bun::IsolatedModuleCache::insert(vm, moduleKey, provider.get());
                RELEASE_AND_RETURN(scope, rejectOrResolve(JSC::JSSourceCode::create(vm, JSC::SourceCode(provider))));
            }
        }
        }
    }

    // When "bun test" is NOT enabled, disable users from overriding builtin modules
    if (!isBunTest && asksPlugins) {
        JSC::JSValue virtualModuleResult = Bun::runVirtualModule(globalObject, specifier, wasModuleMock, onLoad);
        RETURN_IF_EXCEPTION(scope, {});
        if (virtualModuleResult) {
            RELEASE_AND_RETURN(scope, handleAnswer(virtualModuleResult));
        }
    }

    const bool useIsolationCache = Bun::IsolatedModuleCache::canUse(vm, bunVM, typeAttribute);
    // The VM only learns that the entry point has loaded from transpiling it.
    if (useIsolationCache && !Bun__VM__isMainModule(bunVM, specifier)) {
        if (auto* cached = Bun::IsolatedModuleCache::lookup(vm, specifier->toWTFString(BunString::ZeroCopy), pluginContents)) {
            Bun::IsolatedModuleCache::didLoadInGraph(globalObject, graph, specifier->toWTFString(BunString::ZeroCopy));
            // didFulfillPendingVirtualModule checks this to tell a source from an error, so set it on a cache hit too.
            res->success = true;
            if (cached->sourceType() != JSC::SourceProviderSourceType::Program) {
                RELEASE_AND_RETURN(scope, rejectOrResolve(JSC::JSSourceCode::create(vm, JSC::SourceCode(Ref(*cached)))));
            }
            // Mirror the guard in requireFromIsolatedModuleCache: a Module.wrap override only
            // affects CJS evaluation, so don't serve a cached Program-type provider
            // when one is active in this global — fall through to re-transpile.
            if (!globalObject->hasOverriddenModuleWrapper) {
                if constexpr (allowPromise) {
                    if (waitsForOtherImports(globalObject, *specifier))
                        RELEASE_AND_RETURN(scope, holdCommonJSFile(globalObject, graph, specifierJS, Ref(*cached), cached->m_tag == ResolvedSourceTagPackageJSONTypeModule));
                }
                auto created = Bun::createCommonJSModule(globalObject, graph, specifierJS, Ref(*cached), cached->m_tag == ResolvedSourceTagPackageJSONTypeModule);
                EXCEPTION_ASSERT(created.has_value() == !scope.exception());
                if (created.has_value()) {
                    RELEASE_AND_RETURN(scope, rejectOrResolve(JSSourceCode::create(vm, WTF::move(created.value()))));
                }
                if constexpr (allowPromise) {
                    auto* exception = scope.exception();
                    (void)scope.tryClearException();
                    RELEASE_AND_RETURN(scope, rejectedInternalPromise(globalObject, exception));
                } else {
                    scope.release();
                    return {};
                }
            }
        }
    }

    if (pluginContents) {
        // As in fetchCommonJSModuleNonBuiltin.
        if (Bun::isCodeGenerationFromStringsStrict()) [[unlikely]]
            RELEASE_AND_RETURN(scope, reject(Bun::createCodeGenerationFromStringsError(globalObject)));
        JSC::callRemovable<Bun::Feature::RuntimeTranspiler, JSC::RemovedFeatureStub::Abort, Bun__transpileVirtualModule>(globalObject, specifier, referrer, &pluginContents->string, pluginContents->loader, pluginContents->moduleType, res);
    } else if constexpr (allowPromise) {
        auto* pendingCtx = Bun__transpileFile(bunVM, globalObject, specifier, referrer, typeAttribute, res, true, false, BunLoaderTypeNone, graph ? JSValue::encode(graph->loader()) : JSC::EncodedJSValue {});
        if (pendingCtx) {
            return pendingCtx;
        }
    } else {
        Bun__transpileFile(bunVM, globalObject, specifier, referrer, typeAttribute, res, false, false, BunLoaderTypeNone);
    }

    if (res->success && res->result.value.isCommonJSModule) {
        auto provider = commonJSProviderOfPluginContents(globalObject, specifier->toWTFString(BunString::ZeroCopy), typeAttribute, pluginContents, res->result.value);
        if constexpr (allowPromise) {
            if (waitsForOtherImports(globalObject, *specifier)) {
                bool ignoreESModuleAnnotation = res->result.value.tag == ResolvedSourceTagPackageJSONTypeModule;
                if (!provider) {
                    provider = Zig::SourceProvider::create(globalObject, res->result.value, JSC::SourceProviderSourceType::Program);
                    if (useIsolationCache)
                        Bun::IsolatedModuleCache::insertIfAbsent(vm, specifier->toWTFString(BunString::ZeroCopy), static_cast<Zig::SourceProvider&>(*provider));
                }
                RELEASE_AND_RETURN(scope, holdCommonJSFile(globalObject, graph, specifierJS, provider.releaseNonNull(), ignoreESModuleAnnotation));
            }
        }
        auto created = provider
            ? Bun::createCommonJSModule(globalObject, graph, specifierJS, provider.releaseNonNull(), res->result.value.tag == ResolvedSourceTagPackageJSONTypeModule)
            : Bun::createCommonJSModule(globalObject, graph, specifierJS, res->result.value);
        EXCEPTION_ASSERT(created.has_value() == !scope.exception());
        if (created.has_value()) {
            RELEASE_AND_RETURN(scope, rejectOrResolve(JSSourceCode::create(vm, WTF::move(created.value()))));
        }

        if constexpr (allowPromise) {
            auto* exception = scope.exception();
            (void)scope.tryClearException();
            RELEASE_AND_RETURN(scope, rejectedInternalPromise(globalObject, exception));
        } else {
            scope.release();
            return {};
        }
    }

    if (!res->success) {
        throwException(scope, res->result.err, globalObject);
        auto* exception = scope.exception();
        (void)scope.tryClearException();
        RELEASE_AND_RETURN(scope, reject(exception));
    }

    const auto sourceCodeForValue = [&](JSC::JSValue value) {
        if (Bun__pretendsToBeNode && !pluginContents && (specifier->toWTFString(BunString::ZeroCopy).startsWithIgnoringASCIICase("data:application/json,"_s) || specifier->toWTFString(BunString::ZeroCopy).startsWithIgnoringASCIICase("data:application/json;"_s))) [[unlikely]]
            return createJSValueExportDefaultOnlySourceCode(globalObject, value, specifier->toWTFString());
        // What the hooks of node:module load as JSON has no named exports.
        if (globalObject->moduleHooks() && (pluginContents ? pluginContents->isFromModuleHooks && pluginContents->loader == BunLoaderTypeJSON : !value.isObject())) [[unlikely]]
            return createJSValueExportDefaultOnlySourceCode(globalObject, value, specifier->toWTFString());
        return createJSValueModuleSourceCode(vm, value, specifier->toWTFString(BunString::ZeroCopy));
    };

    // The JSONForObjectLoader tag is source code returned from Bun that needs
    // to go through the JSON parser in JSC.
    //
    // We don't use JSON.parse directly in JS because we want the top-level keys of the JSON
    // object to be accessible as named imports.
    //
    // We don't use Bun's JSON parser because JSON.parse is faster and
    // handles stack overflow better.
    //
    // When parsing tsconfig.*.json or jsconfig.*.json, we go through Bun's JSON
    // parser instead to support comments and trailing commas.
    if (res->result.value.tag == SyntheticModuleType::JSONForObjectLoader) {
        WTF::String jsonSource = res->result.value.source_code.toWTFString(BunString::NonNull);
        JSC::JSValue value = parseJSONModule(globalObject, jsonSource);
        if (Bun__pretendsToBeNode && !scope.exception() && !pluginContents) [[unlikely]]
            value = shareImportedJSONWithRequire(globalObject, graph, specifier->toWTFString(), value);
        if (scope.exception()) [[unlikely]] {
            auto* exception = scope.exception();
            (void)scope.tryClearException();
            RELEASE_AND_RETURN(scope, reject(exception));
        }

        // JSON can become strings, null, numbers, booleans so we must handle "export default 123"
        RELEASE_AND_RETURN(scope, rejectOrResolve(sourceCodeForValue(value)));
    }
    // TOML and JSONC may go through here
    else if (res->result.value.tag == SyntheticModuleType::ExportsObject) {
        JSC::JSValue value = JSC::JSValue::decode(res->result.value.jsvalue_for_export);
        if (!value) {
            RELEASE_AND_RETURN(scope, reject(JSC::createSyntaxError(globalObject, "Failed to parse Object"_s)));
        }

        // JSON can become strings, null, numbers, booleans so we must handle "export default 123"
        RELEASE_AND_RETURN(scope, rejectOrResolve(sourceCodeForValue(value)));
    } else if (res->result.value.tag == SyntheticModuleType::ExportDefaultObject) {
        JSC::JSValue value = JSC::JSValue::decode(res->result.value.jsvalue_for_export);
        if (!value) {
            RELEASE_AND_RETURN(scope, reject(JSC::createSyntaxError(globalObject, "Failed to parse Object"_s)));
        }

        // JSON can become strings, null, numbers, booleans so we must handle "export default 123"
        RELEASE_AND_RETURN(scope, rejectOrResolve(exportDefaultObjectSourceCode(vm, res->result.value, value, specifier->toWTFString(BunString::ZeroCopy))));
    }

    if (res->result.value.tag == SyntheticModuleType::ExportDefaultOnly) {
        JSC::JSValue value = JSC::JSValue::decode(res->result.value.jsvalue_for_export);
        RELEASE_AND_RETURN(scope, rejectOrResolve(createJSValueExportDefaultOnlySourceCode(globalObject, value, specifier->toWTFString(BunString::ZeroCopy))));
    }

    auto provider = Zig::SourceProvider::create(globalObject, res->result.value);
    if (useIsolationCache) {
        auto key = specifier->toWTFString(BunString::ZeroCopy);
        Bun::IsolatedModuleCache::insert(vm, key, provider.get(), pluginContents);
        Bun::IsolatedModuleCache::didLoadInGraph(globalObject, graph, key);
    }
    RELEASE_AND_RETURN(scope, rejectOrResolve(JSC::JSSourceCode::create(vm, JSC::SourceCode(WTF::move(provider)))));
}

template<bool allowPromise>
static JSValue fetchESMSourceCodeFromLoadHooks(Zig::GlobalObject* globalObject, Bun::JSModuleGraph* graph, JSC::JSString* specifierJS, ErrorableResolvedSource* res, BunString* specifier, BunString* referrer, BunString* typeAttribute, JSValue loadHooksResult)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* bytes = dynamicDowncast<JSC::JSUint8Array>(asObject(loadHooksResult)->getDirect(vm, JSC::Identifiers::sourceAtom()));
    if (bytes && Bun__pretendsToBeNode) {
        loadHooksResult = wrapWasmModule(globalObject, specifierJS, bytes);
        RETURN_IF_EXCEPTION(scope, {});
    } else if (bytes) {
        auto key = specifier->toWTFString();
        auto* source = JSSourceCode::create(vm, JSC::SourceCode(JSC::WebAssemblySourceProvider::create(Vector<uint8_t>(bytes->span()), Zig::toSourceOrigin(key, false), key)));
        if constexpr (allowPromise)
            RELEASE_AND_RETURN(scope, resolvedInternalPromise(globalObject, source));
        return source;
    }
    EnsureStillAliveScope keepSourceAlive(loadHooksResult);
    CodeString code = getLoadResultCode(globalObject, loadHooksResult);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, fetchESMSourceCode<allowPromise>(globalObject, graph, specifierJS, res, specifier, referrer, typeAttribute, false, &code));
}

JSValue fetchESMSourceCodeSync(
    Zig::GlobalObject* globalObject,
    Bun::JSModuleGraph* graph,
    JSC::JSString* specifierJS,
    ErrorableResolvedSource* res,
    BunString* specifier,
    BunString* referrer,
    BunString* typeAttribute,
    JSValue loadHooksResult)
{
    if (loadHooksResult) [[unlikely]]
        return fetchESMSourceCodeFromLoadHooks<false>(globalObject, graph, specifierJS, res, specifier, referrer, typeAttribute, loadHooksResult);
    return fetchESMSourceCode<false>(globalObject, graph, specifierJS, res, specifier, referrer, typeAttribute);
}

JSValue fetchESMSourceCodeAsync(
    Zig::GlobalObject* globalObject,
    Bun::JSModuleGraph* graph,
    JSC::JSString* specifierJS,
    ErrorableResolvedSource* res,
    BunString* specifier,
    BunString* referrer,
    BunString* typeAttribute,
    JSValue loadHooksResult)
{
    if (loadHooksResult) [[unlikely]]
        return fetchESMSourceCodeFromLoadHooks<true>(globalObject, graph, specifierJS, res, specifier, referrer, typeAttribute, loadHooksResult);
    return fetchESMSourceCode<true>(globalObject, graph, specifierJS, res, specifier, referrer, typeAttribute);
}

// Returns the JSSourceCode or a promise for it. Empty without an exception means it's waiting on the next onLoad callback's promise.
static JSValue didFulfillPendingVirtualModule(Zig::GlobalObject* globalObject, PendingVirtualModuleResult* pendingModule, JSValue value)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue moduleMock = pendingModule->internalField(PendingVirtualModuleResult::ModuleMock).get();
    bool fetchesAgain = false;
    if (moduleMock) {
        fetchesAgain = !Bun::isModuleMockInUse(globalObject, moduleMock.getObject());
        RETURN_IF_EXCEPTION(scope, {});
        value = fetchesAgain ? JSValue() : moduleMock;
    }

    BunPlugin::OnLoad::Matches matches;
    if (JSValue onLoadPath = pendingModule->internalField(PendingVirtualModuleResult::OnLoadPath).get()) {
        matches.path = asString(onLoadPath);
        if (JSValue callbacks = pendingModule->internalField(PendingVirtualModuleResult::OnLoadCallbacks).get()) {
            auto* array = uncheckedDowncast<JSArray>(callbacks);
            for (unsigned i = 0; i < array->length(); i++)
                matches.callbacks.append(array->getIndexQuickly(i));
            if (matches.callbacks.hasOverflowed()) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return {};
            }
        }

        // A require() gets the answer that the import gets in the end. While a callback runs, and after one threw, that is the promise for the module.
        JSValue graphOfFetch = pendingModule->internalField(PendingVirtualModuleResult::ModuleGraph).get();
        auto* graph = graphOfFetch ? uncheckedDowncast<Bun::JSModuleGraph>(graphOfFetch) : nullptr;
        auto& answers = Bun::answersForImportsOf(globalObject, graph);
        JSCell* owner = graph ? static_cast<JSCell*>(graph) : globalObject;
        WTF::String key { asString(pendingModule->internalField(0).get())->value(globalObject)->get() };
        RETURN_IF_EXCEPTION(scope, {});
        JSValue settled = pendingModule->internalField(PendingVirtualModuleResult::OnLoadPromise).get();
        auto kept = answers.find(key);
        if (kept != answers.end() && kept->value.askedByRequire && kept->value.timesCleared == globalObject->onLoadPlugins.timesCleared) {
            value = kept->value.answer.get();
            matches.next = std::exchange(kept->value.askedByRequire, 0);
            kept->value.next += matches.next;
            if (kept->value.hasRun)
                Bun::forgetAnswerForImport(globalObject, graph, key);
        } else {
            BunPlugin::OnLoad::replaceAnswerForImport(vm, answers, owner, key, settled, pendingModule->internalPromise(), 0);
            value = BunPlugin::OnLoad::ask(globalObject, matches, value);
            RETURN_IF_EXCEPTION(scope, {});
            BunPlugin::OnLoad::replaceAnswerForImport(vm, answers, owner, key, pendingModule->internalPromise(), value, matches.next);
        }
        if (auto* promise = value ? dynamicDowncast<JSC::JSPromise>(value) : nullptr) {
            waitForOnLoad(globalObject, pendingModule, promise, matches);
            RELEASE_AND_RETURN(scope, JSValue());
        }
    }

    JSString* specifierJS = asString(pendingModule->internalField(0).get());
    WTF::String specifierWtf { specifierJS->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, {});
    WTF::String referrerWtf { asString(pendingModule->internalField(1).get())->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, {});
    BunString specifier = Bun::toString(specifierWtf);
    BunString referrer = Bun::toString(referrerWtf);
    WTF::String typeAttributeWtf;
    if (JSValue typeAttributeJS = pendingModule->internalField(PendingVirtualModuleResult::TypeAttribute).get()) {
        typeAttributeWtf = asString(typeAttributeJS)->value(globalObject)->get();
        RETURN_IF_EXCEPTION(scope, {});
    }
    BunString typeAttribute = Bun::toString(typeAttributeWtf);
    JSValue graph = pendingModule->internalField(PendingVirtualModuleResult::ModuleGraph).get();
    const ModuleFetch fetch { graph ? uncheckedDowncast<Bun::JSModuleGraph>(graph) : nullptr, specifierJS, typeAttributeWtf.isNull() ? nullptr : &typeAttribute, matches };
    ErrorableResolvedSource res;

    if (!value)
        RELEASE_AND_RETURN(scope, fetchESMSourceCode<true>(globalObject, fetch.graph, specifierJS, &res, &specifier, &referrer, fetch.typeAttribute, !fetchesAgain));

    JSValue result = handleVirtualModuleResult<false>(globalObject, value, &res, &specifier, &referrer, fetch, !!moduleMock);
    RETURN_IF_EXCEPTION(scope, {});
    if (!res.success && !result.inherits<JSC::JSPromise>()) [[unlikely]] {
        throwException(globalObject, scope, result);
        return {};
    }
    return result;
}
}

using namespace Bun;

BUN_DEFINE_HOST_FUNCTION(jsFunctionEvictIsolationSourceProviderCache, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSValue arg = callFrame->argument(0);
    if (arg.isUndefined()) {
        Bun::IsolatedModuleCache::clear(vm);
        return JSC::JSValue::encode(JSC::jsUndefined());
    }
    auto* str = arg.toStringOrNull(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (str) {
        WTF::String key { str->value(globalObject)->get() };
        RETURN_IF_EXCEPTION(scope, {});
        Bun::IsolatedModuleCache::evict(vm, key);
    }
    return JSC::JSValue::encode(JSC::jsUndefined());
}

BUN_DEFINE_HOST_FUNCTION(jsFunctionOnLoadObjectResultResolve, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    PendingVirtualModuleResult* pendingModule = dynamicDowncast<PendingVirtualModuleResult>(callFrame->argument(1));
    if (!pendingModule) [[unlikely]]
        return JSValue::encode(jsUndefined());

    JSC::JSValue result = didFulfillPendingVirtualModule(static_cast<Zig::GlobalObject*>(globalObject), pendingModule, callFrame->argument(0));
    if (!result && !scope.exception())
        return JSValue::encode(jsUndefined());

    JSC::JSPromise* promise = pendingModule->internalPromise();
    pendingModule->internalField(0).set(vm, pendingModule, JSC::jsUndefined());
    pendingModule->internalField(1).set(vm, pendingModule, JSC::jsUndefined());
    pendingModule->internalField(2).set(vm, pendingModule, JSC::jsUndefined());
    if (scope.exception()) [[unlikely]] {
        promise->rejectWithCaughtException(vm, scope);
        return JSValue::encode(jsUndefined());
    }
    scope.release();
    if (auto* fetching = dynamicDowncast<JSC::JSPromise>(result))
        promise->pipeFrom(vm, fetching);
    else
        promise->fulfill(vm, result);
    return JSValue::encode(jsUndefined());
}

BUN_DEFINE_HOST_FUNCTION(jsFunctionOnLoadObjectResultReject, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    JSC::JSValue reason = callFrame->argument(0);
    PendingVirtualModuleResult* pendingModule = dynamicDowncast<PendingVirtualModuleResult>(callFrame->argument(1));
    if (!pendingModule) [[unlikely]]
        return JSValue::encode(jsUndefined());
    pendingModule->internalField(0).set(vm, pendingModule, JSC::jsUndefined());
    pendingModule->internalField(1).set(vm, pendingModule, JSC::jsUndefined());
    JSC::JSPromise* promise = pendingModule->internalPromise();

    pendingModule->internalField(2).set(vm, pendingModule, JSC::jsUndefined());
    promise->reject(vm, reason);

    return JSValue::encode(jsUndefined());
}
