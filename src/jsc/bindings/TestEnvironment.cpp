#include "root.h"

#include "TestEnvironment.h"

#include "BunClientData.h"
#include "InternalModuleRegistry.h"
#include "GeneratedDomContext.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/AOTRealmStartup.h>
#include <JavaScriptCore/ProxyObject.h>

const JSC::GlobalObjectMethodTable& methodTableOfProgram(int32_t executionContextId);

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__TestEnvironment__setupFunction(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(Bun::DeclaredModuleLoad::requireForCommandLine(globalObject, Bun::InternalModuleRegistry::InternalTestEnvironment)));
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__TestGlobals__getRestoreFunction(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(Bun::DeclaredModuleLoad::requireForCommandLine(globalObject, Bun::InternalModuleRegistry::InternalTestGlobals)));
}

JSC_DEFINE_CUSTOM_GETTER(trapOfChaiStandIn, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue, JSC::PropertyName trap))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSC::JSValue traps = Bun::DeclaredModuleLoad::requireForCommandLine(defaultGlobalObject(globalObject), Bun::InternalModuleRegistry::InternalTestChai);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(traps.get(globalObject, trap)));
}

JSC_DEFINE_HOST_FUNCTION(throwChaiIsMissing, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    return JSC::throwVMError(globalObject, scope, "\"assert\" and \"should\" from \"vitest\" need the package \"chai\""_s);
}

// See src/js/internal/test/chai.ts, which loads when the first trap is read.
extern "C" [[ZIG_EXPORT(check_slow)]] void Bun__TestChai__putStandIns(Zig::GlobalObject* globalObject, JSC::EncodedJSValue vitest)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* handler = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    auto* trap = JSC::CustomGetterSetter::create(vm, trapOfChaiStandIn, nullptr);
    for (auto name : { "apply"_s, "defineProperty"_s, "deleteProperty"_s, "get"_s, "getOwnPropertyDescriptor"_s, "has"_s, "ownKeys"_s, "set"_s })
        handler->putDirectCustomAccessor(vm, JSC::Identifier::fromString(vm, name), trap, JSC::PropertyAttribute::CustomValue | JSC::PropertyAttribute::ReadOnly);
    for (auto name : { "assert"_s, "should"_s }) {
        auto* target = JSC::JSFunction::create(vm, globalObject, 0, name, throwChaiIsMissing, JSC::ImplementationVisibility::Public);
        auto* standIn = JSC::ProxyObject::create(globalObject, target, handler);
        RETURN_IF_EXCEPTION(scope, );
        asObject(JSC::JSValue::decode(vitest))->putDirect(vm, JSC::Identifier::fromString(vm, name), standIn);
    }
}

namespace Bun {

// Not a derived realm of the test file's global, which would be retired with the file.
static Zig::GlobalObject* lastingRealm(JSC::VM& vm)
{
    auto* clientData = WebCore::clientData(vm);
    if (!clientData->testEnvironmentRealm) {
        // As in Zig__GlobalObject__createForTestIsolation(): the concurrent marker must not see a global that is half initialized.
        JSC::DeferGC deferGC(vm);
        auto identifier = WebCore::ScriptExecutionContext::generateIdentifier();
        auto& methodTable = vm.hasCompiledCode() ? methodTableOfProgram(identifier) : Zig::GlobalObject::globalObjectMethodTable();
        auto* realm = Zig::GlobalObject::create(vm, Zig::GlobalObject::createStructure(vm), identifier, &methodTable);
#if ENABLE(AOT)
        if (vm.hasCompiledCode())
            JSC::AOT::acceptForeignBinaryData(realm);
#endif
        JSC::gcProtect(realm);
        clientData->testEnvironmentRealm = realm;
    }
    return static_cast<Zig::GlobalObject*>(clientData->testEnvironmentRealm);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionTestEnvironmentModuleOfLastingRealm, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    return Bun__TestEnvironment__setupFunction(lastingRealm(JSC::getVM(globalObject)));
}

// Whether every change to an own property of `object` changes its structure or one of its property slots.
static bool showsChangesInSlots(JSC::VM& vm, JSC::JSObject* object, JSC::Structure* structure)
{
    if (structure->isDictionary() || JSC::hasIndexedProperties(structure->indexingType()))
        return false;
    // Such as globalThis, which forwards to the global object. A function only makes `name`, `length` and `prototype` late.
    if (structure->typeInfo().overridesGetOwnPropertySlot() && object->type() != JSC::JSFunctionType)
        return false;

    // A write to a custom value goes to a native setter.
    bool hasCustomValue = false;
    structure->forEachProperty(vm, [&](const auto& entry) {
        hasCustomValue = !!(entry.attributes() & JSC::PropertyAttribute::CustomValue);
        return !hasCustomValue;
    });
    if (structure->hasNonReifiedStaticProperties()) {
        for (auto* info = object->classInfo(); info && !hasCustomValue; info = info->parentClass) {
            if (auto* table = info->staticPropHashTable) {
                for (auto& entry : *table)
                    hasCustomValue |= !!(entry.attributes() & JSC::PropertyAttribute::CustomValue);
            }
        }
    }
    return !hasCustomValue;
}

template<typename Functor>
static void forEachPropertySlot(JSC::JSObject* object, JSC::Structure* structure, const Functor& functor)
{
    auto visit = [&](JSC::PropertyOffset offset) {
        JSC::JSValue value = object->getDirect(offset);
        functor(value ? value : JSC::jsUndefined());
    };
    for (unsigned i = 0, size = structure->inlineSize(); i < size; ++i)
        visit(i);
    for (unsigned i = 0, size = structure->outOfLineSize(); i < size; ++i)
        visit(JSC::firstOutOfLineOffset + i);
}

// For each object its structure and then its property slots, or null if those do not tell whether it has changed.
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionShapesOfObjects, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto* objects = uncheckedDowncast<JSC::JSArray>(callFrame->uncheckedArgument(0));
    JSC::MarkedArgumentBuffer shapes;
    for (unsigned i = 0, length = objects->length(); i < length; ++i) {
        auto* object = asObject(objects->getIndexQuickly(i));
        auto* structure = object->structure();
        if (!showsChangesInSlots(vm, object, structure)) {
            shapes.append(JSC::jsNull());
            continue;
        }
        shapes.append(structure);
        forEachPropertySlot(object, structure, [&](JSC::JSValue value) { shapes.append(value); });
    }
    return JSC::JSValue::encode(JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), shapes));
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionIndexesOfChangedObjects, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto* objects = uncheckedDowncast<JSC::JSArray>(callFrame->uncheckedArgument(0));
    auto* shapes = uncheckedDowncast<JSC::JSArray>(callFrame->uncheckedArgument(1));
    JSC::MarkedArgumentBuffer changed;
    unsigned next = 0;
    for (unsigned i = 0, length = objects->length(); i < length; ++i) {
        JSC::JSValue shape = shapes->getIndexQuickly(next++);
        if (shape.isNull()) {
            changed.append(JSC::jsNumber(i));
            continue;
        }
        auto* object = asObject(objects->getIndexQuickly(i));
        auto* structure = uncheckedDowncast<JSC::Structure>(shape.asCell());
        unsigned slot = next;
        next += structure->inlineSize() + structure->outOfLineSize();
        bool isSame = object->structure() == structure;
        if (isSame)
            forEachPropertySlot(object, structure, [&](JSC::JSValue value) { isSame &= value == shapes->getIndexQuickly(slot++); });
        if (!isSame)
            changed.append(JSC::jsNumber(i));
    }
    return JSC::JSValue::encode(JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), changed));
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionDeleteOwnProperty, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* object = asObject(callFrame->uncheckedArgument(0));
    auto key = callFrame->uncheckedArgument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSC::VM::DeletePropertyModeScope ignoreConfigurable(vm, JSC::VM::DeletePropertyMode::IgnoreConfigurable);
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::jsBoolean(JSC::JSCell::deleteProperty(object, globalObject, key))));
}

} // namespace Bun
