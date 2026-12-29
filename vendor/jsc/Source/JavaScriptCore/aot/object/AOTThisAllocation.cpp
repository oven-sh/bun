/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTClassTable.h"

#if ENABLE(AOT)

#include "AOTClassPrototype.h"
#include "AOTClassToken.h"
#include "AOTClosure.h"
#include "AOTCompiledCallee.h"
#include "AOTObject.h"
#include "AOTObjectInternal.h"
#include "AOTObjectModel.h"
#include "AOTPropertyCachesAnswers.h"
#include "AOTRuntimeReporter.h"
#include "AOTState.h"
#include "AOTThisAllocationInlines.h"
#include "FunctionRareData.h"
#include "InternalFunction.h"
#include "JSCInlines.h"
#include "MarkedSpace.h"
#include "ObjectConstructor.h"
#include "StructureCache.h"
#include <algorithm>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

struct ThisPrototype {
    JSObject* prototype;
    const LayoutData* layout;
    bool wasReadWithoutSideEffects;
};

static std::optional<FunctionID> functionInInstance(const Instance& instance, const JSCell* callee)
{
    std::optional<uint32_t> number = closureNumberOf(callee);
    if (!number || callee->structure()->realm() != instance.globalObject)
        return std::nullopt;
    return FunctionID(instance.tables().closureFunctionWithNumber(*number));
}

enum class Ancestry : uint8_t { NotBelow, Unknown, SameOrBelow };

static Ancestry ancestryOf(const ClassTable& classes, const LayoutData& layout, const LayoutData& base)
{
    for (const LayoutData* current = &layout; current; current = classes.baseOf(*current)) {
        if (current->index == base.index)
            return Ancestry::SameOrBelow;
        if (current->hasUntypedBase)
            return Ancestry::Unknown;
    }
    return Ancestry::NotBelow;
}

static bool inheritsFrom(JSObject* object, const JSObject* prototype)
{
    while (object && object != prototype && object->type() != ProxyObjectType)
        object = object->getPrototypeDirect().getObject();
    return object == prototype;
}

static bool takesLayoutOfConstructor(const ClassTable& classes, const LayoutData& subclass, const LayoutData& constructed)
{
    constexpr OptionSet<ObjectMutation> mutationsOfInstancesOfSubclasses { ObjectMutation::ConstructDirectly, ObjectMutation::ChangePrototype, ObjectMutation::AddProperty };
    if (subclass.index == constructed.index)
        return false;
    return ancestryOf(classes, subclass, constructed) == Ancestry::Unknown && constructed.shape && constructed.isPreferredToLayoutBelow(subclass) && !constructed.impossibleMutations().containsAny(mutationsOfInstancesOfSubclasses);
}

const LayoutData* ClassTable::constructorFunctionWithPrototype(VM& vm, JSObject* prototype) const
{
    ClassSide side;
    const LayoutData* held = classHeldBy(prototype, side);
    if (!held && prototype->type() == FinalObjectType) {
        JSValue constructor = prototype->getDirect(vm, Identifiers::constructorAtom());
        auto* function = constructor && constructor.isObject() ? dynamicDowncast<Closure>(asObject(constructor)) : nullptr;
        if (!function || Instance::owning(function) != &m_state.instance || function->prototypeProperty(vm) != JSValue(prototype))
            return nullptr;
        held = classConstructedBy(functionOfOwnClosure(*function));
        side = ClassSide::Prototype;
    }
    return held && side == ClassSide::Prototype && !isDefinedByClass(*held) && !isClassOfCreatedObjects(*held) ? held : nullptr;
}

const LayoutData* ClassTable::constructorFunctionWithMostFields(VM& vm, const LayoutData* own, JSObject* prototype) const
{
    constexpr OptionSet<ObjectMutation> mutationsOfInstancesOfSubclasses { ObjectMutation::ConstructDirectly, ObjectMutation::ChangePrototype, ObjectMutation::AddProperty };
    if (own ? !own->hasUntypedBase || isDefinedByClass(*own) : prototype->type() != FinalObjectType)
        return nullptr;
    bool borrowsPrototypeOfOtherClass = !own && constructorFunctionWithPrototype(vm, prototype);
    if (borrowsPrototypeOfOtherClass)
        return nullptr;
    const LayoutData* found = nullptr;
    for (JSObject* object = prototype->getPrototypeDirect().getObject(); object && object->type() != ProxyObjectType; object = object->getPrototypeDirect().getObject()) {
        const LayoutData* above = constructorFunctionWithPrototype(vm, object);
        const LayoutData* below = found ? found : own;
        for (const LayoutData* expected = own ? assumedBaseOf(*own) : nullptr; above && expected; expected = assumedBaseOf(*expected)) {
            if (expected->index == above->index)
                above = nullptr;
        }
        if (above && above->shape && (below ? above->isPreferredToLayoutBelow(*below) : above->numberOfFields) && !above->impossibleMutations().containsAny(mutationsOfInstancesOfSubclasses))
            found = above;
    }
    return found;
}

bool ClassTable::mayGainLayoutAbove(VM& vm, JSObject* prototype) const
{
    const JSObject* objectPrototype = m_state.instance.globalObject->objectPrototype();
    for (JSObject* object = prototype->getPrototypeDirect().getObject(); object && object != objectPrototype && object->type() != ProxyObjectType; object = object->getPrototypeDirect().getObject()) {
        if (object->type() == FinalObjectType && !constructorFunctionWithPrototype(vm, object))
            return true;
    }
    return false;
}

static unsigned inlineCapacityFor(unsigned numberOfProperties)
{
    numberOfProperties = std::min<unsigned>(numberOfProperties, JSFinalObject::maxInlineCapacity);
    size_t inlineCapacity = (MarkedSpace::optimalSizeFor(JSFinalObject::allocationSize(numberOfProperties)) - JSFinalObject::allocationSize(0)) / sizeof(EncodedJSValue);
    return std::min<size_t>(inlineCapacity, JSFinalObject::maxInlineCapacity);
}

static JSValue ownPrototypeProperty(VM& vm, JSObject* compiledCallee)
{
    ASSERT(CompiledCallee::isCompiledCallee(compiledCallee));
    auto* closure = dynamicDowncast<Closure>(compiledCallee);
    if (!closure)
        CompiledCallee::reifyProperties(vm, compiledCallee);
    unsigned attributes = 0;
    JSValue prototype = compiledCallee->getDirect(vm, Identifiers::prototypeAtom(), attributes);
    if (!prototype)
        return closure ? closure->prototypeProperty(vm) : JSValue();
    if (attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue)
        return { };
    return prototype;
}

static std::optional<ThisPrototype> resolveThisPrototype(JSGlobalObject* globalObject, ClassTable& classes, Instance& instance, const LayoutData* constructorLayout, JSObject* newTarget)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ThisPrototype result { nullptr, nullptr, false };
    JSValue prototype;
    if (std::optional<FunctionID> target = functionInInstance(instance, newTarget)) {
        prototype = ownPrototypeProperty(vm, newTarget);
        result.wasReadWithoutSideEffects = !!prototype;
        const LayoutData* targetLayout = classes.classConstructedBy(*target);
        if (targetLayout && constructorLayout && ancestryOf(classes, *targetLayout, *constructorLayout) != Ancestry::NotBelow)
            result.layout = targetLayout;
    }
    if (!prototype) {
        if (JSObject* remembered = classes.tryReadPrototypePropertyAtRememberedPlace(newTarget)) {
            result.prototype = remembered;
            return result;
        }
        prototype = newTarget->get(globalObject, Identifiers::prototypeAtom());
        RETURN_IF_EXCEPTION(scope, std::nullopt);
    }
    if (prototype.isObject()) {
        result.prototype = asObject(prototype);
        return result;
    }
    JSGlobalObject* realm = getFunctionRealm(globalObject, newTarget);
    RETURN_IF_EXCEPTION(scope, std::nullopt);
    result.prototype = realm->objectPrototype();
    return result;
}

void ClassTable::keepWordsOfObjectWithoutFields(const LayoutData& layout, const Object& born)
{
    RELEASE_ASSERT(layout.size > sizeof(JSCell) && !(layout.size % sizeof(uint64_t)));
    size_t numberOfWords = (layout.size - sizeof(JSCell)) / sizeof(uint64_t);
    Vector<uint64_t, 0, CrashOnOverflow, 16, StorageMalloc> words(numberOfWords);
    memcpySpan(words.mutableSpan(), std::span { reinterpret_cast<const uint64_t*>(&born) + sizeof(JSCell) / sizeof(uint64_t), numberOfWords });
    m_wordsOfObjectsWithoutFields.set(layout.index, WTF::move(words));
}

Object* ClassTable::createWithoutFields(VM& vm, Structure* structure, const LayoutData& layout)
{
    Object* object = Object::create(vm, structure, layout, layout.size, orderWordOf(0, 0));
    validateMutation(vm, *object, ObjectMutation::ConstructDirectly);
    CompiledStructure* compiled = uncheckedDowncast<CompiledStructure>(structure);
    if (!compiled->wordsOfObjectWithoutFields()) {
        if (!wordsOfObjectWithoutFields(layout))
            keepWordsOfObjectWithoutFields(layout, *object);
        compiled->setWordsOfObjectWithoutFields(wordsOfObjectWithoutFields(layout));
    }
    return object;
}

Object* ClassTable::createClassInstance(VM& vm, const LayoutData& classLayout, JSObject* prototype)
{
    RELEASE_ASSERT(classLayout.shape);
    return createWithoutFields(vm, m_state.objects->structures.objectStructure(vm, classLayout.shape, prototype), classLayout);
}

static bool isRememberedFor(FunctionRareData& rareData, Structure* remembered, JSObject* constructor, JSObject* newTarget)
{
    uint32_t rememberedConstructor = rareData.compiledAllocationConstructor();
    if (constructor == newTarget)
        return isConstructorThatIsNewTarget(rememberedConstructor);
    return closureNumberOf(constructor) == rememberedConstructor && constructor->structure()->realm() == remembered->realm();
}

JSObject* ClassTable::createThis(JSGlobalObject* globalObject, JSObject* constructor, JSObject* newTarget)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSFunction* target = dynamicDowncast<JSFunction>(newTarget);
    FunctionRareData* rareData = target ? target->rareData() : nullptr;
    Structure* remembered = rareData ? rareData->compiledAllocationStructure() : nullptr;
    if (remembered && isRememberedFor(*rareData, remembered, constructor, newTarget)) {
        if (const LayoutData* layout = compiledLayoutOrNull(remembered))
            return createWithoutFields(vm, remembered, *layout);
        return constructEmptyObject(vm, remembered);
    }

    std::optional<FunctionID> function = functionInInstance(m_state.instance, constructor);
    const LayoutData* constructorLayout = function ? classConstructedBy(*function) : nullptr;
    RELEASE_ASSERT(!constructorLayout || !constructorLayout->hasUntypedBase || !isDefinedByClass(*constructorLayout));

    std::optional<ThisPrototype> resolved = resolveThisPrototype(globalObject, *this, m_state.instance, constructorLayout, newTarget);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSObject* prototype = resolved->prototype;
    const LayoutData* layout = resolved->layout;
    bool takesConstructorLayout = layout && constructorLayout && takesLayoutOfConstructor(*this, *layout, *constructorLayout) && inheritsFrom(prototype, prototypeForInstancesOf(vm, constructor))
        && !(layout->shape && m_state.objects->structures.objectStructure(vm, constructorLayout->shape, prototype)->hasOtherPrototype());
    if (takesConstructorLayout) {
        layout = constructorLayout;
        countEvent(vm, RuntimeCounterID::DynamicSubclassInstances);
    } else if (const LayoutData* above = function && constructor == newTarget ? constructorFunctionWithMostFields(vm, layout, prototype) : nullptr) {
        layout = above;
        countEvent(vm, RuntimeCounterID::DynamicSubclassInstances);
    } else if (!layout && constructorLayout && constructor != newTarget)
        layout = constructorFunctionBelow(vm, *constructorLayout, prototype);
    bool canRemember = resolved->wasReadWithoutSideEffects && target && function;

    JSObject* object = layout && layout->shape
        ? static_cast<JSObject*>(createClassInstance(vm, *layout, prototype))
        : createOrdinaryInstance(globalObject, layout ? layout->numberOfFields : 0, prototype);
    if (JSCell*& constructedOnce = m_calleesConstructedOnce[indexOfCalleeWithThisBeside(newTarget)]; !constructedOnce && !layout && function && constructor == newTarget && mayGainLayoutAbove(vm, prototype)) {
        constructedOnce = newTarget;
        return object;
    }
    if (canRemember) {
        Structure* structure = object->structure();
        uint32_t number = m_tables.closureNumberOf(function->index());
        if (constructor == newTarget) {
            bool isWholeConstruction = !compiledLayoutOrNull(structure) && structure->inlineCapacity() == JSFinalObject::defaultInlineCapacity && m_tables.closureNumberOnlyReturns(number);
            number = isWholeConstruction ? trivialConstructorIsNewTarget : constructorIsNewTarget;
        }
        if (remembered && isConstructorThatIsNewTarget(rareData->compiledAllocationConstructor()) != (constructor == newTarget)) {
            rememberThisBesideCallee(vm, newTarget, constructor == newTarget ? structure : remembered);
            if (constructor == newTarget)
                return object;
        }
        target->ensureRareData(vm)->setCompiledAllocation(vm, structure, number);
    } else if (resolved->wasReadWithoutSideEffects && function && constructor == newTarget)
        rememberThisBesideCallee(vm, newTarget, object->structure());
    return object;
}

JSObject* ClassTable::tryCreateInstanceBelowObject(VM& vm, JSObject* objectConstructor, JSObject* newTarget)
{
    InstanceBelowObject& remembered = m_instancesBelowObject[indexOfInstanceBelowObject(newTarget)];
    if (remembered.newTarget == newTarget) {
        JSObject* prototype = tryReadPrototypePropertyAtRememberedPlace(newTarget);
        if (prototype && remembered.structure->storedPrototype() == prototype) {
            const LayoutData& instanceLayout = *compiledLayoutOrNull(remembered.structure);
            Object* instance = createWithoutFields(vm, remembered.structure, instanceLayout);
            size_t numberOfWords = instanceLayout.size / sizeof(uint64_t);
            LocalAllocator* allocator = vm.cellSpace().allocatorFor(instanceLayout.size, AllocatorForMode::AllocatorIfExists).localAllocator();
            if (remembered.newTarget == newTarget && allocator && numberOfWords <= HeirTemplate::maxWords && instanceLayout.size == numberOfWords * sizeof(uint64_t) && isDefinedByClass(instanceLayout)) {
                HeirTemplate& made = m_heirTemplates[subclassTemplateIndex(newTarget)];
                made = { newTarget, objectConstructor, std::bit_cast<const uint8_t*>(allocator), 0, 0, 0, static_cast<uint32_t>(numberOfWords), { } };
                std::ranges::copy(std::span { reinterpret_cast<const uint64_t*>(instance), numberOfWords }, made.words.begin());
                made.words[0] = cellHeaderFor(remembered.structure);
            }
            return instance;
        }
    }
    std::optional<FunctionID> target = functionInInstance(m_state.instance, newTarget);
    const LayoutData* layout = target ? classConstructedBy(*target) : nullptr;
    if (!layout || !layout->shape)
        return nullptr;
    const LayoutData* topmost = layout;
    while (const LayoutData* base = baseOf(*topmost))
        topmost = base;
    JSValue prototype = topmost->hasUntypedBase ? ownPrototypeProperty(vm, newTarget) : JSValue();
    if (!prototype || !prototype.isObject())
        return nullptr;
    Object* instance = createClassInstance(vm, *layout, asObject(prototype));
    if (auto* closure = dynamicDowncast<Closure>(newTarget)) {
        rememberPlaceOfPrototypeProperty(vm, closure, asObject(prototype));
        remembered = { newTarget, instance->structure() };
    }
    return instance;
}

void ClassTable::rememberThisBesideCallee(VM& vm, JSObject* callee, Structure* structureOfThis)
{
    if (!flattenOnce(vm, callee))
        return;
    Structure* structure = callee->structure();
    unsigned attributes = 0;
    PropertyOffset offset = structure->isDictionary() ? invalidOffset : structure->get(vm, Identifiers::prototypeAtom(), attributes);
    if (!isValidOffset(offset) || (attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue))
        return;
    rememberPlaceOfPrototypeProperty(structure, offset);
    m_thisBesideCallees[indexOfCalleeWithThisBeside(callee)] = { callee, structureOfThis };
}

JSFinalObject* ClassTable::createOrdinaryInstance(JSGlobalObject* realm, unsigned numberOfProperties, JSObject* prototype)
{
    unsigned capacity = inlineCapacityFor(std::max<unsigned>(JSFinalObject::defaultInlineCapacity, numberOfProperties));
    return constructEmptyObject(realm->vm(), realm->structureCache().emptyObjectStructureForPrototype(realm, prototype, capacity));
}

JSObject* ClassTable::prototypeForInstancesOf(VM& vm, JSObject* compiledCallee)
{
    JSValue prototype = ownPrototypeProperty(vm, compiledCallee);
    return prototype && prototype.isObject() ? asObject(prototype) : m_state.instance.globalObject->objectPrototype();
}

void ClassTable::rememberPlaceOfPrototypeProperty(VM& vm, Closure* function, JSObject* prototype)
{
    Structure* structure = function->structure();
    if (!flattenOnce(vm, function))
        return;
    unsigned attributes = 0;
    PropertyOffset offset = structure->get(vm, Identifiers::prototypeAtom(), attributes);
    if (!isValidOffset(offset)) {
        const LayoutData* classLayout = classConstructedBy(functionOfOwnClosure(*function));
        if (classLayout && isDefinedByClass(*classLayout)) {
            auto set = std::span { m_prototypesOfClassObjects }.subspan(indexOfClassObject(function)).first<2>();
            if (set[0].classObject != function)
                set[1] = std::exchange(set[0], { function, prototype });
        }
        return;
    }
    if (attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue)
        return;
    rememberPlaceOfPrototypeProperty(structure, offset);
}

void ClassTable::rememberPlaceOfPrototypeProperty(Structure* structure, PropertyOffset offset)
{
    uint32_t structureID = structure->id().bits();
    auto set = std::span { m_placesOfPrototypeProperties }.subspan(indexOfPlace(structureID)).first<2>();
    if (set[0].structureID != structureID)
        set[1] = std::exchange(set[0], { structureID, indexRelativeToBase(offset) });
}

JSObject* ClassTable::prototypeOfClassObject(VM& vm, Closure* classObject)
{
    Structure* structure = classObject->structure();
    unsigned attributes = 0;
    PropertyOffset offset = structure->isDictionary() ? invalidOffset : structure->get(vm, Identifiers::prototypeAtom(), attributes);
    if (isValidOffset(offset) && !(attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue)) [[likely]] {
        if (JSValue stored = classObject->getDirect(offset); stored.isObject()) [[likely]] {
            rememberPlaceOfPrototypeProperty(structure, offset);
            return asObject(stored);
        }
    }
    JSValue prototype = classObject->prototypeProperty(vm);
    if (!prototype || !prototype.isObject())
        return nullptr;
    rememberPlaceOfPrototypeProperty(vm, classObject, asObject(prototype));
    return asObject(prototype);
}

const LayoutData* ClassTable::classWithPrototype(JSObject* prototype) const
{
    if (prototype == m_lastEvaluation.prototype)
        return m_lastEvaluation.classLayout;
    if (auto* lazyPrototype = dynamicDowncast<ClassPrototype>(prototype))
        return classOf(*lazyPrototype);
    ClassSide side;
    const LayoutData* held = classHeldBy(prototype, side);
    return held && side == ClassSide::Prototype && isDefinedByClass(*held) ? held : nullptr;
}

static JSCell* closureEnvironmentOf(State& state, const Object& object, const FieldData& field)
{
    SlotData slot = object.layout().closureEnvironmentSlotOf(field);
    return cellInSlot(slot.representation(), &object.at<uint8_t>(slot.offset), state.instance.cellCageBase);
}

static JSValue valueForInstance(VM& vm, State& state, const Object& allocated, const FieldData& field, JSObject& instance)
{
    if (field.slot.representation() != SlotRepresentation::DeferredClosure)
        return allocated.read(field);
    if (allocated.at<uint32_t>(field.slot.offset) != uncreatedDeferredClosure)
        return allocated.read(field);
    JSValue captured;
    if (field.flags & fieldDeferredClosureCapturesObject)
        captured = &instance;
    else if (field.flags & fieldDeferredClosureCapturesEnvironment)
        captured = closureEnvironmentOf(state, allocated, field);
    return state.objects->closures.createClosureOver(vm, FunctionID(state.tables.closureFunctionWithNumber(allocated.layout().deferredClosureNumberOf(field))), captured);
}

static void shareClosureEnvironment(VM& vm, State& state, const Object& allocated, const FieldData& field, Object& instance, const FieldData& target)
{
    JSCell* environment = closureEnvironmentOf(state, allocated, field);
    if (!environment)
        return;
    SlotData slot = instance.layout().closureEnvironmentSlotOf(target);
    bool isStored = tryWriteSlot(state.instance, slot.representation(), &instance.at<uint8_t>(slot.offset), environment);
    RELEASE_ASSERT(isStored);
    vm.writeBarrier(&instance, environment);
}

static bool looksFilledWhenNotListed(const FieldData& field)
{
    return !mayBeCreatedByStore(field.slot.representation());
}

static void copyFieldToInstance(VM& vm, State& state, const Object& allocated, const FieldData& field, Object& instance)
{
    UniquedStringImpl* name = propertyNameOf(vm, allocated, field);
    const FieldData* target = instance.fieldNamed(state, name);
    if (target && target->slot.representation() == SlotRepresentation::DeferredClosure && target->flags & field.flags & fieldDeferredClosureCapturesEnvironment)
        shareClosureEnvironment(vm, state, allocated, field, instance, *target);
    if (looksFilledWhenNotListed(field) && (!target || !looksFilledWhenNotListed(*target)))
        return;
    JSValue value = valueForInstance(vm, state, allocated, field, instance);
    ASSERT(value);
    bool hasSameAttributes = target && instance.attributesOf(*target) == allocated.attributesOf(field);
    std::optional<AcceptedValue> accepted = hasSameAttributes ? state.objects->layouts.accept(*target, value) : std::nullopt;
    if (accepted && instance.store(vm, *target, *accepted)) {
        if (!looksFilledWhenNotListed(*target))
            instance.didCreateField(state, *target, !!instance.slotOf(*target));
        return;
    }
    if (looksFilledWhenNotListed(field))
        return;
    instance.putDirectFromNativeCode(vm, name, value, allocated.attributesOf(field));
}

static void defineFieldOnInstance(VM& vm, State& state, const Object& allocated, const FieldData& field, JSObject& instance)
{
    if (looksFilledWhenNotListed(field))
        return;
    UniquedStringImpl* name = field.isPrivate() ? ClassToken::nameBesideFields(vm, allocated, field, isCompiledObject(&instance)) : propertyNameOf(vm, allocated, field);
    JSValue value = valueForInstance(vm, state, allocated, field, instance);
    ASSERT(value);
    if (isCompiledObject(&instance))
        uncheckedDowncast<Object>(&instance)->putDirectFromNativeCode(vm, name, value, allocated.attributesOf(field));
    else
        instance.putDirect(vm, name, value, allocated.attributesOf(field));
}

void ClassTable::forgetInstancesBelowPrototypes()
{
    m_state.instance.classes.instancesBelowPrototypes = { };
    m_instancesBelowPrototypes.clear();
    m_numberOfInstancesBelowPrototypes = 0;
    m_wordsOfInstancesWithoutFields.clear();
}

void ClassTable::rememberInstanceBelow(VM& vm, uint32_t allocationOfSite, JSObject* prototype, const Object& instance, size_t size)
{
    LocalAllocator* allocator = vm.cellSpace().allocatorFor(size, AllocatorForMode::EnsureAllocator).localAllocator();
    if (!allocator)
        return;

    auto placeOf = [&](const JSCell* wanted, uint64_t site) -> InstanceBelowPrototype& {
        uint64_t mask = (m_instancesBelowPrototypes.size() - 1) << shiftOfInstanceBelowPrototype;
        for (uint64_t offset = firstOffsetOfInstanceBelowPrototype(std::bit_cast<uintptr_t>(wanted), static_cast<uint32_t>(site));; offset += sizeof(InstanceBelowPrototype)) {
            InstanceBelowPrototype& entry = m_instancesBelowPrototypes[(offset & mask) >> shiftOfInstanceBelowPrototype];
            if (!entry.prototype || (entry.prototype == wanted && entry.allocationOfSite == site))
                return entry;
        }
    };
    if (2 * (m_numberOfInstancesBelowPrototypes + 1) > m_instancesBelowPrototypes.size()) {
        Vector<InstanceBelowPrototype> former = std::exchange(m_instancesBelowPrototypes, Vector<InstanceBelowPrototype>(FillWith { }, std::max<size_t>(8, 2 * m_instancesBelowPrototypes.size()), InstanceBelowPrototype { }));
        for (const InstanceBelowPrototype& entry : former) {
            if (entry.prototype)
                placeOf(entry.prototype, entry.allocationOfSite) = entry;
        }
    }
    if (InstanceBelowPrototype& entry = placeOf(prototype, allocationOfSite); !entry.prototype) {
        Vector<uint64_t> words(FillWith { }, allocator->cellSize() / sizeof(uint64_t), static_cast<uint64_t>(0));
        memcpySpan(asMutableByteSpan(words.mutableSpan()), std::span { reinterpret_cast<const uint8_t*>(&instance), size });
        words[0] = cellHeaderFor(instance.structure());
        m_wordsOfInstancesWithoutFields.append(WTF::move(words));
        entry = { prototype, allocationOfSite, allocator, m_wordsOfInstancesWithoutFields.last().span().data() };
        ++m_numberOfInstancesBelowPrototypes;
        countEvent(vm, RuntimeCounterID::InstanceTemplatesCached);
    }
    m_state.instance.classes.instancesBelowPrototypes = { m_instancesBelowPrototypes.span().data(), (m_instancesBelowPrototypes.size() - 1) << shiftOfInstanceBelowPrototype };
}

const LayoutData* ClassTable::constructorFunctionBelow(VM& vm, const LayoutData& above, JSObject* prototype) const
{
    const LayoutData* held = constructorFunctionWithPrototype(vm, prototype);
    if (!held || !held->shape || held->impossibleMutations().containsAny({ ObjectMutation::ConstructDirectly, ObjectMutation::AddProperty }))
        return nullptr;
    for (const LayoutData* current = assumedBaseOf(*held); current; current = assumedBaseOf(*current)) {
        if (current->index == above.index)
            return held;
    }
    return nullptr;
}

JSObject* ClassTable::instanceWithPrototype(VM& vm, Object* allocated, JSObject* prototype, bool holdsNoField)
{
    const LayoutData& allocatedLayout = allocated->layout();
    bool listsNoField = holdsNoField || allocated->orderWord() == orderWordOf(0, 0);
    const LayoutData& allocatedClass = classOfInstances(allocatedLayout);
    const LayoutData* requested = isDefinedByClass(allocatedClass) ? classWithPrototype(prototype) : nullptr;
    const LayoutData* constructorFunction = requested || !isDefinedByClass(allocatedClass) ? nullptr : constructorFunctionBelow(vm, allocatedClass, prototype);
    if (constructorFunction) {
        countEvent(vm, RuntimeCounterID::DynamicSubclassInstances);
        if (listsNoField)
            return createClassInstance(vm, *constructorFunction, prototype);
    }
    Ancestry ancestry = requested ? ancestryOf(*this, *requested, allocatedClass) : Ancestry::Unknown;

    constexpr OptionSet<ObjectMutation> mutationsOfInstancesOfSubclasses { ObjectMutation::ConstructDirectly, ObjectMutation::ChangePrototype, ObjectMutation::AddProperty };
    auto inheritsByRecord = [&](const LayoutData& above) {
        for (const LayoutData* current = requested; current; current = assumedBaseOf(*current)) {
            if (current->index == above.index)
                return true;
        }
        return false;
    };
    bool looksAbove = isDefinedByClass(allocatedClass) && ancestry == Ancestry::Unknown;
    for (JSObject* object = prototype; looksAbove && object && object->type() != ProxyObjectType; object = object->getPrototypeDirect().getObject()) {
        const LayoutData* above = classWithPrototype(object);
        Ancestry ancestryOfAbove = above ? ancestryOf(*this, *above, allocatedClass) : Ancestry::Unknown;
        if (ancestryOfAbove == Ancestry::NotBelow)
            break;
        if (above && above->shape && above->isPreferredToLayoutBelow(requested ? *requested : allocatedLayout) && !inheritsByRecord(*above) && !above->impossibleMutations().containsAny(mutationsOfInstancesOfSubclasses)) {
            requested = above;
            ancestry = ancestryOfAbove;
            countEvent(vm, RuntimeCounterID::DynamicSubclassInstances);
        }
        looksAbove = ancestryOfAbove != Ancestry::SameOrBelow;
    }

    if (!requested || requested->index == allocatedClass.index) {
        validateMutation(vm, *allocated, ObjectMutation::ConstructDirectly);
        if (!requested && isDefinedByClass(allocatedClass))
            validateMutation(vm, *allocated, ObjectMutation::ChangePrototype);
        allocated->setPrototypeAtCreation(vm, prototype);
        return allocated;
    }
    bool hasShapeOfRequestedClass = ancestry != Ancestry::NotBelow && requested->shape;
    JSObject* instance = hasShapeOfRequestedClass ? static_cast<JSObject*>(createClassInstance(vm, *requested, prototype)) : createOrdinaryInstance(m_state.instance.globalObject, allocatedLayout.numberOfFields, prototype);
    if (listsNoField)
        return instance;
    allocated->forEachFieldInKeyOrder(m_state, [&](uint16_t index) {
        const FieldData& field = allocatedLayout.fields()[index];
        if (hasShapeOfRequestedClass && ancestry == Ancestry::SameOrBelow)
            copyFieldToInstance(vm, m_state, *allocated, field, *uncheckedDowncast<Object>(instance));
        else
            defineFieldOnInstance(vm, m_state, *allocated, field, *instance);
    });
    return instance;
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
