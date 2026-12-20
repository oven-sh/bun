#include "root.h"
#include "NodePerformance.h"

#include "ErrorCode.h"
#include "GeneratedPerformance.h"
#include "InternalModuleRegistry.h"
#include "NodeCommandLine.h"
#include "RemovableFeatures.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/CustomGetterSetter.h>
#include <JavaScriptCore/ObjectConstructor.h>
#if ENABLE(AOT)
#include <JavaScriptCore/AOTMembersLeftOut.h>
#endif

namespace Bun {

using namespace JSC;

static JSValue requirePerformanceMember(Zig::GlobalObject* globalObject, PropertyName name)
{
    if (WTF::equal(name.uid(), "nodeTiming"_s))
        return BUN_REQUIRE_INTERNAL_MODULE(globalObject, InternalPerfPerformance, "Performance.prototype.nodeTiming", "nodeTiming"_s);
    if (WTF::equal(name.uid(), "timerify"_s))
        return BUN_REQUIRE_INTERNAL_MODULE(globalObject, InternalPerfPerformance, "Performance.prototype.timerify", "timerify"_s);
    return BUN_REQUIRE_INTERNAL_MODULE(globalObject, InternalPerfPerformance, "Performance.prototype.eventLoopUtilization", "eventLoopUtilization"_s);
}

static JSC_DECLARE_CUSTOM_GETTER(loadPerformanceMember);
JSC_DEFINE_CUSTOM_GETTER(loadPerformanceMember, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue holder, PropertyName name))
{
    auto& vm = lexicalGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* prototype = asObject(JSValue::decode(holder));
    auto* globalObject = defaultGlobalObject(prototype->globalObject());
    JSValue value = requirePerformanceMember(globalObject, name);
#if ENABLE(AOT)
    if (vm.hasCompiledCode() && scope.exception()) [[unlikely]]
        value = AOT::takeOmittedMemberPlaceholder(globalObject, makeString("performance."_s, StringView(name.uid())), prototype);
#endif
    RETURN_IF_EXCEPTION(scope, {});

    unsigned attributes = 0;
    if (prototype->getDirect(vm, name, attributes) && attributes & PropertyAttribute::CustomValue) {
        AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
        prototype->putDirect(vm, name, value, attributes & ~static_cast<unsigned>(PropertyAttribute::CustomValue));
    }
    return JSValue::encode(value);
}

bool isUnloadedPerformanceMember(const PropertySlot& slot)
{
    if (!slot.isCustom() || slot.customGetter() != GetValueFunc(loadPerformanceMember))
        return false;
    JSValue module = defaultGlobalObject(slot.slotBase()->globalObject())->internalModuleRegistry()->internalField(InternalModuleRegistry::InternalPerfPerformance).get();
    return !module || module.isUndefined();
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/perf/performance.js
static JSC_DECLARE_HOST_FUNCTION(nodePerformanceToJSON);
JSC_DEFINE_HOST_FUNCTION(nodePerformanceToJSON, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* performance = dynamicDowncast<Bindgen::Generated::JSPerformance>(callFrame->thisValue());
    if (!performance)
        return ERR::INVALID_THIS(scope, globalObject, "Performance"_s);

    auto* result = constructEmptyObject(globalObject);
    for (auto key : { "nodeTiming"_s, "timeOrigin"_s, "eventLoopUtilization"_s }) {
        auto name = Identifier::fromString(vm, key);
        JSValue value = performance->get(globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        if (key == "eventLoopUtilization"_s) {
            value = JSC::call(globalObject, value, performance, ArgList(), "this.eventLoopUtilization is not a function"_s);
            RETURN_IF_EXCEPTION(scope, {});
        }
        result->putDirect(vm, name, value);
    }
    return JSValue::encode(result);
}

void finishPerformancePrototype(VM& vm, JSObject* prototype)
{
    auto* lazy = CustomGetterSetter::create(vm, loadPerformanceMember, nullptr);
    for (auto name : { "nodeTiming"_s, "timerify"_s, "eventLoopUtilization"_s })
        prototype->putDirectCustomAccessor(vm, Identifier::fromString(vm, name), lazy, PropertyAttribute::CustomValue | PropertyAttribute::DontEnum);
    if (Bun__pretendsToBeNode)
        prototype->putDirect(vm, vm.propertyNames->toJSON, JSFunction::create(vm, prototype->globalObject(), 0, "toJSON"_s, nodePerformanceToJSON, ImplementationVisibility::Public));
}

} // namespace Bun
