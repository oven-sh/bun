#include "NodeRealmFlags.h"

#include "ErrorCode.h"
#include "GeneratedGlobalScope.h"
#include "InternalModuleRegistry.h"
#include "ZigGlobalObject.h"
#include "isBuiltinModule.h"
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/Lookup.h>
#include <JavaScriptCore/ObjectPrototype.h>

extern "C" uint8_t Bun__Node__DisableProto;

namespace Bun {

using namespace JSC;

// This runs once for a realm, and only with a flag.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

JSC_DEFINE_HOST_FUNCTION(throwProtoAccess, (JSGlobalObject * globalObject, CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    return throwError(globalObject, scope, ErrorCode::ERR_PROTO_ACCESS, "Accessing Object.prototype.__proto__ has been disallowed with --disable-proto=throw"_s);
}

void applyDisableProtoFlag(JSGlobalObject* globalObject)
{
    if (!Bun__Node__DisableProto) [[likely]]
        return;
    auto& vm = globalObject->vm();
    auto* prototype = globalObject->objectPrototype();
    JSCell::deleteProperty(prototype, globalObject, vm.propertyNames->underscoreProto);
    if (Bun__Node__DisableProto == 1)
        return;
    auto* thrower = JSFunction::create(vm, globalObject, 0, String(), throwProtoAccess, ImplementationVisibility::Public);
    prototype->putDirectAccessor(globalObject, vm.propertyNames->underscoreProto, GetterSetter::create(vm, globalObject, thrower, thrower), PropertyAttribute::Accessor | PropertyAttribute::DontEnum);
}

// [Exposed=*] in Web IDL, and what the table of Bun's global object takes over from the engine.
static bool isExposedInShadowRealm(StringView name)
{
    static constexpr ASCIILiteral names[] = {
        "AbortController"_s,
        "AbortSignal"_s,
        "ByteLengthQueuingStrategy"_s,
        "CompressionStream"_s,
        "CountQueuingStrategy"_s,
        "CustomEvent"_s,
        "DecompressionStream"_s,
        "DOMException"_s,
        "Event"_s,
        "EventTarget"_s,
        "QuotaExceededError"_s,
        "TextDecoder"_s,
        "TextDecoderStream"_s,
        "TextEncoder"_s,
        "TextEncoderStream"_s,
        "URL"_s,
        "URLSearchParams"_s,
    };
    return name.startsWith("Readable"_s) || name.startsWith("TransformStream"_s) || name.startsWith("WritableStream"_s)
        || std::ranges::any_of(names, [&](auto exposed) { return name == exposed; });
}

NEVER_INLINE void applyNodeShadowRealmRestrictions(Zig::GlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Tools, applyNodeShadowRealmRestrictions);
    BUN_REMOVABLE_DEFINITION(RuntimeTranspiler, applyNodeShadowRealmRestrictions);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    globalObject->isNodeShadowRealm = true;
    VM::DeletePropertyModeScope deleteModeScope(vm, VM::DeletePropertyMode::IgnoreConfigurable);
    auto remove = [&](ASCIILiteral name) {
        JSCell::deleteProperty(globalObject, globalObject, Identifier::fromString(vm, name));
        CLEAR_IF_EXCEPTION(scope);
    };
    for (auto& value : *Zig::GlobalObject::info()->staticPropHashTable) {
        if (!isExposedInShadowRealm(value.m_key) && !JSGlobalObject::info()->staticPropHashTable->entry(Identifier::fromString(vm, value.m_key)))
            remove(value.m_key);
    }
    for (auto name : { "self"_s, "onmessage"_s, "onerror"_s })
        remove(name);
}

#pragma clang attribute pop

static bool isEnumerableInNode(StringView name)
{
    static constexpr ASCIILiteral names[] = {
        "atob"_s,
        "btoa"_s,
        "clearImmediate"_s,
        "clearInterval"_s,
        "clearTimeout"_s,
        "crypto"_s,
        "fetch"_s,
        "global"_s,
        "navigator"_s,
        "performance"_s,
        "queueMicrotask"_s,
        "setImmediate"_s,
        "setInterval"_s,
        "setTimeout"_s,
        "structuredClone"_s,
    };
    return std::ranges::any_of(names, [&](auto enumerable) { return name == enumerable; });
}

static JSC_DECLARE_CUSTOM_GETTER(reifyHiddenGlobal);
JSC_DEFINE_CUSTOM_GETTER(reifyHiddenGlobal, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue holder, PropertyName name))
{
    auto& vm = lexicalGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = asObject(JSValue::decode(holder));
    auto* entry = Zig::GlobalObject::info()->staticPropHashTable->entry(name);
    reifyStaticProperty(vm, Zig::GlobalObject::info(), name, *entry, *globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue value = globalObject->getDirect(vm, name);
    globalObject->putDirect(vm, name, value, attributesForStructure(entry->attributes()) | PropertyAttribute::DontEnum);
    return JSValue::encode(value);
}

static JSC_DECLARE_CUSTOM_SETTER(replaceHiddenGlobal);
JSC_DEFINE_CUSTOM_SETTER(replaceHiddenGlobal, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue holder, EncodedJSValue value, PropertyName name))
{
    asObject(JSValue::decode(holder))->putDirect(lexicalGlobalObject->vm(), name, JSValue::decode(value), static_cast<unsigned>(PropertyAttribute::DontEnum));
    return true;
}

static JSC_DECLARE_CUSTOM_GETTER(reifyNodeNavigator);
JSC_DEFINE_CUSTOM_GETTER(reifyNodeNavigator, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue holder, PropertyName name))
{
    auto& vm = lexicalGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(asObject(JSValue::decode(holder)));
    JSValue module = DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::InternalNavigator);
    RETURN_IF_EXCEPTION(scope, {});
    bool isClass = name == Identifier::fromString(vm, "Navigator"_s);
    JSValue value = module.get(globalObject, isClass ? name : Identifier::fromString(vm, "createNavigator"_s));
    RETURN_IF_EXCEPTION(scope, {});
    if (!isClass) {
        MarkedArgumentBuffer arguments;
        arguments.append(globalObject->m_navigatorObject.get(globalObject));
        value = call(globalObject, value, getCallData(value), jsUndefined(), arguments);
        RETURN_IF_EXCEPTION(scope, {});
    }
    globalObject->putDirect(vm, name, value, isClass ? static_cast<unsigned>(PropertyAttribute::DontEnum) : 0);
    return JSValue::encode(value);
}

static JSC_DECLARE_CUSTOM_SETTER(replaceEnumerableGlobal);
JSC_DEFINE_CUSTOM_SETTER(replaceEnumerableGlobal, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue holder, EncodedJSValue value, PropertyName name))
{
    asObject(JSValue::decode(holder))->putDirect(lexicalGlobalObject->vm(), name, JSValue::decode(value), 0);
    return true;
}

static JSC_DECLARE_CUSTOM_GETTER(getNodeCrypto);
JSC_DEFINE_CUSTOM_GETTER(getNodeCrypto, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue encodedThis, PropertyName name))
{
    JSValue thisValue = JSValue::decode(encodedThis).toThis(lexicalGlobalObject, ECMAMode::strict());
    if (thisValue != lexicalGlobalObject->globalThis() && !thisValue.isUndefinedOrNull()) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
        // Unlike in Node.js, an object that inherits or copies the property can read it. Otherwise `typeof crypto`
        // would throw in a node:vm sandbox that is such an object, where Node.js answers "undefined".
        bool hasProperty = thisValue.isObject() && asObject(thisValue)->hasProperty(lexicalGlobalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        if (!hasProperty)
            return ERR::INVALID_THIS(scope, lexicalGlobalObject, "nullish or must be the global object"_s);
    }
    return JSValue::encode(defaultGlobalObject(lexicalGlobalObject)->cryptoObject());
}

// Started as `node`: what for-in and Object.keys() list of the global object, and its tag.
extern "C" [[ZIG_EXPORT(nothrow)]] NEVER_INLINE void Bun__applyNodeGlobalEnumerability(Zig::GlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Tools, Bun__applyNodeGlobalEnumerability);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (globalObject->getDirect(vm, vm.propertyNames->toStringTagSymbol))
        return;
    globalObject->putDirect(vm, vm.propertyNames->toStringTagSymbol, jsNontrivialString(vm, "global"_s), PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum);

    auto makeNonEnumerable = [&](const Identifier& name) {
        unsigned attributes;
        JSValue own = globalObject->getDirect(vm, name, attributes);
        if (!own)
            return false;
        attributes |= PropertyAttribute::DontEnum;
        if (own.isGetterSetter())
            globalObject->putDirectNonIndexAccessor(vm, name, uncheckedDowncast<GetterSetter>(own), attributes);
        else if (own.isCustomGetterSetter()) {
            JSCell::deleteProperty(globalObject, globalObject, name);
            scope.assertNoException();
            globalObject->putDirectCustomAccessor(vm, name, own, attributes);
        } else
            globalObject->putDirect(vm, name, own, attributes);
        return true;
    };
    auto* lazy = CustomGetterSetter::create(vm, reifyHiddenGlobal, replaceHiddenGlobal);
    for (auto& value : *Zig::GlobalObject::info()->staticPropHashTable) {
        if (value.attributes() & PropertyAttribute::DontEnum || isEnumerableInNode(value.m_key))
            continue;
        auto name = Identifier::fromString(vm, value.m_key);
        // Deleting one reifies them all, so what is absent then has been deleted.
        if (!makeNonEnumerable(name) && !globalObject->staticPropertiesReified())
            globalObject->putDirectCustomAccessor(vm, name, lazy, attributesForStructure(value.attributes()) | PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);
    }
    for (auto name : { "self"_s, "onmessage"_s, "onerror"_s })
        makeNonEnumerable(Identifier::fromString(vm, name));

    // It has nowhere to send to, and workerpool takes a process that has it for a Web Worker. Deleting it would reify every global.
    if (globalObject->scriptExecutionContext()->isMainThread())
        globalObject->putDirect(vm, Identifier::fromString(vm, "postMessage"_s), jsUndefined(), static_cast<unsigned>(PropertyAttribute::DontEnum));

    if (auto name = Identifier::fromString(vm, "crypto"_s); !globalObject->getDirect(vm, name) && !globalObject->staticPropertiesReified())
        globalObject->putDirectCustomAccessor(vm, name, CustomGetterSetter::create(vm, getNodeCrypto, nullptr), PropertyAttribute::CustomAccessor | PropertyAttribute::ReadOnly);

    if (auto name = Identifier::fromString(vm, "navigator"_s); !globalObject->getDirect(vm, name) && !Bindgen::Generated::JSGlobalScope::isExperimentalWebWorker(globalObject)) {
        globalObject->putDirectCustomAccessor(vm, name, CustomGetterSetter::create(vm, reifyNodeNavigator, replaceEnumerableGlobal), PropertyAttribute::CustomValue | 0);
        globalObject->putDirectCustomAccessor(vm, Identifier::fromString(vm, "Navigator"_s), CustomGetterSetter::create(vm, reifyNodeNavigator, replaceHiddenGlobal), PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);
    }
}

NEVER_INLINE void throwIfNotAllowedInShadowRealm(Zig::GlobalObject* globalObject, const String& specifier, JSValue referrer)
{
    BUN_REMOVABLE_DEFINITION(Tools, throwIfNotAllowedInShadowRealm);
    BUN_REMOVABLE_DEFINITION(RuntimeTranspiler, throwIfNotAllowedInShadowRealm);
    if (!isBuiltinModule(specifier))
        return;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (specifier.contains(':')) {
        throwError(globalObject, scope, ErrorCode::ERR_UNKNOWN_BUILTIN_MODULE, makeString("No such built-in module: "_s, specifier));
        return;
    }
    String importer = referrer.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    throwError(globalObject, scope, ErrorCode::ERR_MODULE_NOT_FOUND, makeString("Cannot find package '"_s, specifier, "' imported from "_s, importer));
}

} // namespace Bun
