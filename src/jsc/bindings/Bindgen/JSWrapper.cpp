#include "root.h"
#include "Bindgen/JSWrapper.h"
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/HeapAnalyzer.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/OwedOutOfMemoryError.h>
#include <JavaScriptCore/ProxyObject.h>

namespace Bun::Bindgen {
using namespace JSC;

STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSClassConstructor, InternalFunction);
STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(JSClassConstructor);
static_assert(Counts::maxCellSize <= MarkedSpace::largeCutoff);

NEVER_INLINE GCClient::IsoSubspace* createSubspaceForClass(VM& vm, unsigned classIndex, size_t cellSize)
{
    return WebCore::subspaceForImplSlow(
        vm,
        WebCore::SubspaceForInit { static_cast<unsigned>(cellSize), JSDestructibleObject::numberOfLowerTierPreciseCells, WebCore::SubspaceForInit::CellType::Destructible, false },
        WebCore::SubspaceSlots {
            OBJECT_OFFSETOF(WebCore::ExtendedDOMClientIsoSubspaces, m_clientSubspaceForBindgenClass) + classIndex * sizeof(GCClient::IsoSubspace*),
            OBJECT_OFFSETOF(WebCore::ExtendedDOMIsoSubspaces, m_subspaceForBindgenClass) + classIndex * sizeof(IsoSubspace*),
        },
        nullptr);
}

static JSBoundFunction* boundFunctionBehind(JSValue receiver, const ClassInfo* info)
{
    // `Object.setPrototypeOf(o, new Proxy(o, {}))` makes a cycle. The walk ends where it comes back to `mark`.
    JSObject* mark = nullptr;
    for (unsigned steps = 1; receiver.isObject(); ++steps) {
        JSObject* object = asObject(receiver);
        if (auto* function = dynamicDowncast<JSBoundFunction>(object)) {
            JSValue boundThis = function->boundThis();
            if (boundThis.isCell() && boundThis.asCell()->classInfo() == info)
                return function;
        }
        if (object == mark)
            return nullptr;
        if (hasOneBitSet(steps))
            mark = object;
        auto* proxy = dynamicDowncast<ProxyObject>(object);
        if (proxy && proxy->isRevoked())
            return nullptr;
        receiver = proxy ? proxy->target() : object->getPrototypeDirect();
    }
    return nullptr;
}

NEVER_INLINE EncodedJSValue getOnBoundFunctionBehind(JSGlobalObject* globalObject, EncodedJSValue receiver, PropertyName name, const ClassInfo* info, GetValueFunc getter)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto* function = boundFunctionBehind(JSValue::decode(receiver), info);
    if (!function)
        return throwVMDOMAttributeGetterTypeError(globalObject, scope, info, name);
    ASSERT(function != JSValue::decode(receiver).asCell());
    RELEASE_AND_RETURN(scope, getter(globalObject, JSValue::encode(function), name));
}

NEVER_INLINE EncodedJSValue callOnBoundFunctionBehind(JSGlobalObject* globalObject, CallFrame* callFrame, const ClassInfo* info, NativeFunction host)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto* function = boundFunctionBehind(callFrame->thisValue(), info);
    if (!function)
        RELEASE_AND_RETURN(scope, Bun::throwInvalidThisCallError(globalObject, callFrame, info->className));
    ASSERT(function != callFrame->thisValue().asCell());
    // The host function reads its receiver from the frame.
    callFrame->setThisValue(function);
    RELEASE_AND_RETURN(scope, host(globalObject, callFrame));
}

void analyzeInternalField(JSCell* cell, HeapAnalyzer& analyzer, JSValue field, ASCIILiteral name)
{
    if (field && field.isCell())
        analyzer.analyzePropertyNameEdge(cell, field.asCell(), Identifier::fromString(cell->vm(), name).impl());
}

void analyzeInternalField(JSCell* cell, HeapAnalyzer& analyzer, JSCellButterfly* slots, ASCIILiteral name)
{
    if (!slots)
        return;
    analyzeInternalField(cell, analyzer, JSValue(slots), name);
    for (unsigned i = 0; i < slots->length(); ++i) {
        if (JSValue value = slots->toButterfly()->contiguous().atUnsafe(i).get(); value && value.isCell())
            analyzer.analyzeIndexEdge(slots, value.asCell(), i);
    }
}

bool isIteratedBy(JSObject* object, NativeFunction expected)
{
    VM& vm = object->vm();
    while (object) {
        if (TypeInfo::overridesGetOwnPropertySlot(object->inlineTypeFlags()) || TypeInfo::hasStaticPropertyTable(object->inlineTypeFlags()) || object->structure()->typeInfo().overridesGetPrototype())
            return false;
        if (JSValue method = object->getDirect(vm, JSC::Identifiers::iteratorSymbol())) {
            auto* function = dynamicDowncast<JSFunction>(method);
            return function && function->isHostFunction() && function->nativeFunction() == toTagged(expected);
        }
        object = object->getPrototypeDirect().getObject();
    }
    return false;
}

const ClassInfo JSClassConstructor::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSClassConstructor) };

JSC_DEFINE_HOST_FUNCTION(callJSClassConstructor, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* constructor = uncheckedDowncast<JSClassConstructor>(callFrame->jsCallee());
    return Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, makeString(constructor->name(), " constructor cannot be invoked without 'new'"_s));
}

JSC_DEFINE_HOST_FUNCTION(illegalConstructor, (JSGlobalObject * globalObject, CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    return Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, "Illegal constructor"_s);
}

JSClassConstructor::JSClassConstructor(VM& vm, Structure* structure, NativeFunction call, NativeFunction construct)
    : Base(vm, structure, call, construct)
{
}

JSClassConstructor* JSClassConstructor::create(VM& vm, JSGlobalObject* globalObject, ASCIILiteral name, NativeFunction call, NativeFunction construct, unsigned length, std::span<const HashTableValue> tableValues, JSObject* prototype, JSObject* base)
{
    auto* structure = createStructure(vm, globalObject, base ? base : globalObject->functionPrototype());
    auto* constructor = new (NotNull, allocateCell<JSClassConstructor>(vm)) JSClassConstructor(vm, structure, call, construct);
    constructor->finishCreation(vm, length, name, PropertyAdditionMode::WithoutStructureTransition);
    // Reifying makes the structure a dictionary, even for no properties.
    if (!tableValues.empty())
        Bun::reifyStaticPropertyTable(vm, info(), tableValues, *constructor);
    constructor->putDirectWithoutTransition(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    return constructor;
}

JSObject* createClassPrototype(VM& vm, JSGlobalObject* globalObject, JSObject* prototypeBase, const ClassInfo* info, std::span<const HashTableValue> tableValues)
{
    auto* structure = JSFinalObject::createStructure(vm, globalObject, prototypeBase, 0);
    structure->setMayBePrototype(true);
    JSObject* prototype = JSFinalObject::create(vm, structure);
    Bun::reifyStaticPropertyTable(vm, info, tableValues, *prototype);
    return prototype;
}

Structure* structureForClass(JSGlobalObject* globalObject, unsigned classIndex)
{
    auto* global = defaultGlobalObject(globalObject);
    return global->m_bindgenAdditions.m_classes[classIndex].get(global);
}

JSObject* prototypeForClass(JSGlobalObject* globalObject, unsigned classIndex)
{
    auto* global = defaultGlobalObject(globalObject);
    return global->m_bindgenAdditions.m_classes[classIndex].prototype(global);
}

JSObject* constructorForClass(JSGlobalObject* globalObject, unsigned classIndex)
{
    auto* global = defaultGlobalObject(globalObject);
    return global->m_bindgenAdditions.m_classes[classIndex].constructor(global);
}

Structure* structureForNewTarget(JSGlobalObject* globalObject, CallFrame* callFrame, unsigned classIndex)
{
    // JSC_GET_DERIVED_STRUCTURE, for a Structure that is not a member of the global object.
    JSObject* newTarget = asObject(callFrame->newTarget());
    if (newTarget == callFrame->jsCallee()) [[likely]] {
        // A Zig::GlobalObject created the callee, and holds `m_classes`.
        auto* global = uncheckedDowncast<Zig::GlobalObject>(globalObject);
        return global->m_bindgenAdditions.m_classes[classIndex].get(global);
    }
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* functionGlobalObject = tryGetFunctionRealm(newTarget);
    if (!functionGlobalObject)
        functionGlobalObject = globalObject;
    RELEASE_AND_RETURN(scope, InternalFunction::createSubclassStructure(globalObject, newTarget, structureForClass(functionGlobalObject, classIndex)));
}

}

extern "C" JSC::EncodedJSValue Bun__Bindgen__constructorForClass(JSC::JSGlobalObject* globalObject, uint32_t classIndex)
{
    return JSC::JSValue::encode(Bun::Bindgen::constructorForClass(globalObject, classIndex));
}

extern "C" JSC::JSGlobalObject* Bun__Bindgen__globalObjectOf(JSC::JSObject* wrapper)
{
    return wrapper->globalObject();
}

// The payload was written after `finishCreation`: the fence of ~ObjectInitializationScope.
extern "C" void Bun__Bindgen__notifyInitialized(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell, size_t extraMemorySize)
{
    auto& vm = JSC::getVM(globalObject);
    vm.mutatorFence();
    vm.heap.reportExtraMemoryAllocated(cell, extraMemorySize);
}

extern "C" void Bun__Bindgen__setInternalField(JSC::JSGlobalObject* globalObject, JSC::JSCell* cell, uint32_t offset, JSC::EncodedJSValue value)
{
    auto* field = reinterpret_cast<JSC::WriteBarrier<JSC::Unknown>*>(reinterpret_cast<uint8_t*>(cell) + offset);
    field->set(JSC::getVM(globalObject), cell, JSC::JSValue::decode(value));
}

extern "C" JSC::JSGlobalObject* Bun__Bindgen__defaultGlobalObject(JSC::JSGlobalObject* globalObject) { return defaultGlobalObject(globalObject); }

extern "C" JSC::JSGlobalObject* JSC__JSObject__realmMayBeNull(JSC::JSObject* object) { return object->realmMayBeNull(); }

extern "C" bool Bun__Bindgen__mayHaveToStop(JSC::JSGlobalObject* globalObject)
{
    auto& traps = globalObject->vm().traps();
    return traps.maybeNeedHandling() | traps.needsOutOfMemoryError();
}

extern "C" bool Bun__Bindgen__isWithinHeapLimit(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return !throwOutOfMemoryErrorIfOwed(vm, globalObject, scope);
}

extern "C" JSC::EncodedJSValue JSC__JSCellButterfly__tryCreate(JSC::JSGlobalObject* globalObject, uint32_t count)
{
    return JSC::JSValue::encode(JSC::JSCellButterfly::tryCreate(JSC::getVM(globalObject), JSC::CopyOnWriteArrayWithContiguous, count));
}

extern "C" uint32_t JSC__JSCellButterfly__length(JSC::JSCellButterfly* slots) { return slots->length(); }

extern "C" JSC::EncodedJSValue JSC__JSCellButterfly__get(JSC::JSCellButterfly* slots, uint32_t index)
{
    return index < slots->length() ? JSC::JSValue::encode(slots->toButterfly()->contiguous().atUnsafe(index).get()) : JSC::EncodedJSValue {};
}

extern "C" void JSC__JSCellButterfly__set(JSC::JSCellButterfly* slots, JSC::JSGlobalObject* globalObject, uint32_t index, JSC::EncodedJSValue value)
{
    RELEASE_ASSERT(index < slots->length());
    slots->toButterfly()->contiguous().atUnsafe(index).set(JSC::getVM(globalObject), slots, JSC::JSValue::decode(value));
}
