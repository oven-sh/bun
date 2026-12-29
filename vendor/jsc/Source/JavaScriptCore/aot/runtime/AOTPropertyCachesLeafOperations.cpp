/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTRuntimeTable.h"

#if ENABLE(AOT)

#include "AOTAllocationCounts.h"
#include "AOTClosure.h"
#include "AOTCompiledCallee.h"
#include "AOTErrorMessages.h"
#include "AOTGenerator.h"
#include "AOTImage.h"
#include "AOTInstance.h"
#include "AOTModuleNamespace.h"
#include "AOTModules.h"
#include "AOTObject.h"
#include "AOTObjectInternal.h"
#include "AOTObjectModel.h"
#include "AOTOperationArguments.h"
#include "AOTPendingStars.h"
#include "AOTProgramIdentifiers.h"
#include "AOTPropertyCaches.h"
#include "AOTBuiltinOperationSupport.h"
#include "AOTPropertyCachesKeys.h"
#include "AOTPropertyCachesStringKeys.h"
#include "AOTRopeCharacters.h"
#include "AOTRuntimeReporter.h"
#include "AOTState.h"
#include "ArrayStorage.h"
#include "DeferGCInlines.h"
#include "DeferTermination.h"
#include "FunctionPrototype.h"
#include "GetterSetter.h"
#include "JSCInlines.h"
#include "JSGlobalProxy.h"
#include "SparseArrayValueMap.h"
#include <algorithm>
#include <cmath>
#include <wtf/Atomics.h>
#include <wtf/text/StringHasherInlines.h>

namespace JSC { namespace AOT {

struct StructuralRead {
    JSValue value;
    LeafPresence presence { LeafPresence::TakeSlowPath };
};

static ALWAYS_INLINE LeafPresence presenceIn(JSObject* holder, JSObject* receiver)
{
    return holder == receiver ? LeafPresence::Own : LeafPresence::Inherited;
}

static ALWAYS_INLINE StructuralRead lookUpGeneric(JSObject* object, UniquedStringImpl* uid)
{
    if (object->type() == GlobalProxyType && uid->isSymbol() && object->classInfo() == JSGlobalProxy::info())
        object = uncheckedDowncast<JSGlobalProxy>(object)->target();
    for (JSObject* receiver = object;;) {
        Structure* structure = object->structure();
        TypeInfo info = structure->typeInfo();
        bool hasSymbolsOnlyInStructure = uid->isSymbol() && object->type() == GlobalObjectType && object->methodTable()->getOwnPropertySlot == JSGlobalObject::getOwnPropertySlot;
        if (!hasSymbolsOnlyInStructure && (info.overridesGetOwnPropertySlot() || TypeInfo::hasStaticPropertyTable(object->inlineTypeFlags())))
            return { };
        if (hidesObjectsAbove(structure) || structure->isCompiledStructure())
            return { };
        unsigned attributes;
        auto offset = structure->getWithoutMaterializing(uid, attributes);
        if (!offset)
            return { };
        if (isValidOffset(*offset))
            return { attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue ? JSValue() : object->getDirect(*offset), presenceIn(object, receiver) };
        JSValue prototype = object->getPrototypeDirect();
        if (!prototype.isObject())
            return { jsUndefined(), LeafPresence::Absent };
        object = asObject(prototype);
    }
}

static StructuralRead readGeneric(JSObject* base, UniquedStringImpl* uid)
{
    return lookUpGeneric(base, uid);
}

static ALWAYS_INLINE void adoptSharedStructureIfFilled(Instance* instance, JSObject* object)
{
    VM& vm = *instance->vm;
    if (!vm.aotState().hasObjectsBeingFilled || !object->structure()->isDictionary()) [[likely]]
        return;
    if (FirstAdditions* additions = instance->state->firstAdditions.get())
        additions->adoptSharedStructure(vm, object);
}

static JSValue readAboveByChainWalk(Instance* instance, JSObject* object, UniquedStringImpl* uid)
{
    ChainWalk walk = walkChain({ instance->globalObject, object->structure(), object, ChainWalkMode::AllocatesNothing, ChainWalkUse::UsedAtOnce }, uid);
    if (walk.result == ChainWalkResult::Absent)
        return jsUndefined();
    if (walk.result == ChainWalkResult::Unknown || walk.attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue || !isValidOffset(walk.offset))
        return { };
    return valueAtOffset(walk.holder, walk.offset);
}

static JSValue readFieldGeneric(Instance* instance, Object* object, UniquedStringImpl* uid)
{
    VM& vm = *instance->vm;
    const FieldData* field = object->fieldNamed(object->state(), uid);
    if (!field || field->isAccessor() || field->isPrivate() || field->slot.representation() == SlotRepresentation::DeferredClosure)
        return { };
    if (JSValue value = object->readInline(*field))
        return value;
    if (object->hasExtraProperties() && livesInExtraProperties(vm, *object, *field))
        return { };
    return readAboveByChainWalk(instance, object, uid);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTGetGeneric, EncodedJSValue, (Instance* instance, JSCell* base, UniquedStringImpl* uid))
{
    LeafOperationScope leaf(*instance->vm);
    if (Object* object = compiledObjectOrNull(base))
        return JSValue::encode(readFieldGeneric(instance, object, uid));
    return JSValue::encode(readGeneric(asObject(base), uid).value);
}

static StructuralRead readAboveCompiledObject(Instance*, Object&, UniquedStringImpl*);

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTReadBeforeLoop, EncodedJSValue, (Instance* instance, JSCell* base, uint32_t key))
{
    if (Structure* structure = base->structure(); structure->isDictionary() && !instance->state->propertyCaches->mayReadDictionary(structure))
        return JSValue::encode(JSValue());
    return operationAOTReadRunningNoCode(instance, base, key);
}

template<bool isSetter> static ALWAYS_INLINE EncodedJSValue accessorHalfBeforeLoop(Instance* instance, JSCell* base, uint32_t key)
{
    EncodedJSValue isNoGetter = JSValue::encode(jsUndefined());
    if (!base->isObject())
        return isNoGetter;
    VM& vm = *instance->vm;
    LeafOperationScope leaf(vm);
    UniquedStringImpl* uid = instance->state->propertyCaches->nameOf(key).uid;
    auto getterOf = [&](JSValue held) {
        auto* accessor = held && held.isCell() ? dynamicDowncast<GetterSetter>(held.asCell()) : nullptr;
        if constexpr (isSetter)
            return accessor && !accessor->isSetterNull() ? JSValue::encode(accessor->setter()) : isNoGetter;
        return accessor && !accessor->isGetterNull() ? JSValue::encode(accessor->getter()) : isNoGetter;
    };
    JSObject* object = asObject(base);
    Structure* structure = object->structure();
    if (isSetter && structure->typeInfo().overridesPut() && !compiledObjectOrNull(base))
        return isNoGetter;
    if (Object* compiled = compiledObjectOrNull(base)) {
        if (const FieldData* field = compiled->fieldNamed(compiled->state(), uid)) {
            if (field->isPrivate() || (!field->isAccessor() && compiled->isInSlot(*field)))
                return isNoGetter;
            if (field->flags & fieldMayExistWithoutStorage && compiled->isInKeyOrder(compiled->state(), *field))
                return isNoGetter;
            if (field->isAccessor())
                return getterOf(compiled->readInline(*field));
        }
        if (hasPendingStars(*compiled))
            return isNoGetter;
        object = compiled->extraProperties();
        structure = object ? object->structure() : nullptr;
    } else if (structure->typeInfo().overridesGetOwnPropertySlot() || TypeInfo::hasStaticPropertyTable(object->inlineTypeFlags()))
        return isNoGetter;
    if (structure) {
        unsigned attributes;
        auto offset = structure->getWithoutMaterializing(uid, attributes);
        if (!offset)
            return isNoGetter;
        if (isValidOffset(*offset))
            return attributes & PropertyAttribute::Accessor ? getterOf(object->getDirect(*offset)) : isNoGetter;
    }
    ChainWalk walk = walkChain({ instance->globalObject, asObject(base)->structure(), asObject(base), ChainWalkMode::AllocatesNothing, ChainWalkUse::UsedAtOnce }, uid);
    if (walk.result != ChainWalkResult::Found || !(walk.attributes & PropertyAttribute::Accessor) || !isValidOffset(walk.offset))
        return isNoGetter;
    return getterOf(valueAtOffset(walk.holder, walk.offset));
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTGetterBeforeLoop, EncodedJSValue, (Instance* instance, JSCell* base, uint32_t key))
{
    return accessorHalfBeforeLoop<false>(instance, base, key);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTSetterBeforeLoop, EncodedJSValue, (Instance* instance, JSCell* base, uint32_t key))
{
    return accessorHalfBeforeLoop<true>(instance, base, key);
}

static StructuralRead readByFiledSlot(const JSObject* receiver, const Slot& slot)
{
    if (slot.kind == Slot::Kind::Absent)
        return { jsUndefined(), LeafPresence::Absent };
    if (slot.kind != Slot::Kind::Value)
        return { };
    if (slot.has(Slot::isOwn))
        return { valueAtOffset(receiver, slot.offsetInStorage()), LeafPresence::Own };
    return { valueAtOffset(asObject(slot.holder), slot.offsetInStorage()), receiver->type() == GlobalProxyType ? LeafPresence::TakeSlowPath : LeafPresence::Inherited };
}

static StructuralRead readEmptyFieldByFiledSlot(const Object& object, UniquedStringImpl* uid, const Slot& slot)
{
    const FieldData* field = slot.kind == Slot::Kind::Field ? object.fieldNamed(object.state(), uid) : nullptr;
    if (!field || object.isInSlot(*field))
        return { };
    if (slot.has(Slot::absentIsUndefined))
        return { jsUndefined(), LeafPresence::Absent };
    if (slot.has(Slot::emptySlotMayBeUndefined))
        return { jsUndefined(), object.isInKeyOrder(object.state(), *field) ? LeafPresence::Own : LeafPresence::Absent };
    return { };
}

static JSValue readModuleNamespaceExport(Instance* instance, ModuleNamespace* namespaceObject, UniquedStringImpl* uid)
{
    if (Instance::owning(namespaceObject) != instance || namespaceObject->isAnsweredByMock() || namespaceObject->needsModuleInstance())
        return { };
    const Modules& modules = *instance->state->modules;
    ModuleID module = namespaceObject->module();
    if (modules.status(module) != ModuleStatus::Evaluated)
        return { };
    auto index = namespaceObject->find(uid);
    return index ? modules.readExportIfInitialized(module, *index, namespaceObject->bindModuleInstance()) : JSValue();
}

static JSValue getDataProperty(JSObject* holder, PropertyOffset offset, unsigned attributes, PropertySlot& slot)
{
    if (attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue || !isValidOffset(offset))
        return { };
    JSValue value = valueAtOffset(holder, offset);
    if (value)
        slot.setValue(holder, attributes, value, offset);
    return value;
}

static JSValue getFromPrototypeChain(Instance* instance, JSObject* base, UniquedStringImpl* uid, PropertySlot& slot, ChainWalkUse use = ChainWalkUse::KeptForReads)
{
    ChainWalk walk = walkChain({ instance->globalObject, base->structure(), base, ChainWalkMode::AllocatesNothing, use }, uid);
    if (walk.result == ChainWalkResult::Absent)
        return jsUndefined();
    return walk.result == ChainWalkResult::Found ? getDataProperty(walk.holder, walk.offset, walk.attributes, slot) : JSValue();
}

static JSValue getFromCompiledObject(Instance* instance, Object* object, UniquedStringImpl* uid, PropertySlot& slot, bool& shouldCache, ChainWalkUse useOfUncachedAnswer = ChainWalkUse::KeptForReads)
{
    JSValue value;
    if (const FieldData* field = object->fieldNamed(object->state(), uid)) {
        if (field->isAccessor())
            return { };
        if (field->slot.representation() != SlotRepresentation::DeferredClosure)
            value = object->readInline(*field);
    } else if (hasPendingStars(*object))
        return { };
    else if (JSObject* extra = object->extraProperties()) {
        Structure* extraPropertiesStructure = extra->structure();
        unsigned attributes;
        auto offset = extraPropertiesStructure->getWithoutMaterializing(uid, attributes);
        if (!offset)
            return { };
        if (!isValidOffset(*offset)) {
            if (!extraPropertiesStructure->isDictionary())
                return { };
            shouldCache = false;
            return getFromPrototypeChain(instance, object, uid, slot, useOfUncachedAnswer);
        }
        shouldCache &= !extraPropertiesStructure->isUncacheableDictionary();
        if (!(attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue))
            value = extra->getDirect(*offset);
    }
    if (value)
        slot.setValue(object, 0, value);
    return value;
}

static JSValue getFromOrdinaryObject(Instance* instance, JSObject* base, UniquedStringImpl* uid, PropertySlot& slot)
{
    Structure* structure = base->structure();
    if (structure->typeInfo().overridesGetOwnPropertySlot() || TypeInfo::hasStaticPropertyTable(base->inlineTypeFlags()))
        return { };
    unsigned attributes;
    auto offset = structure->getWithoutMaterializing(uid, attributes);
    if (!offset)
        return { };
    return isValidOffset(*offset) ? getDataProperty(base, *offset, attributes, slot) : getFromPrototypeChain(instance, base, uid, slot);
}

static bool hasCompiledStructureAtHand(VM&);

static void nameExtraPropertiesStructure(VM& vm, Object& object)
{
    const CompiledStructure& structure = object.compiledStructure();
    if (!structure.hasExtraProperties() || structure.extraPropertiesStructureID() || !structure.extraPropertiesSlot()) [[likely]]
        return;
    Structure& extraPropertiesStructure = *WTF::opaque(object.extraProperties()->structure());
    if (!extraPropertiesStructure.isDictionary() && (hasCompiledStructureAtHand(vm) || object.state().objects->structures.existingWithExtraProperties(structure, extraPropertiesStructure)))
        object.ensureStructureForExtraProperties(vm);
}

static bool isFunctionThatListsNames(Instance* instance, JSObject* object, UniquedStringImpl* uid)
{
    bool listsNames = object->type() == SlimClosureWithPropertiesType || (object->type() == CompiledClosureType && !uncheckedDowncast<Closure>(object)->classData());
    if (!listsNames || object->structure()->realm() != instance->globalObject)
        return false;
    return uid != Identifiers::lengthAtom() && uid != Identifiers::nameAtom() && uid != Identifiers::prototypeAtom() && uid != Identifiers::underscoreProtoAtom();
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTReadRunningNoCode, EncodedJSValue, (Instance* instance, JSCell* base, uint32_t key))
{
    if (!base->isObject())
        return JSValue::encode(JSValue());
    VM& vm = *instance->vm;
    LeafOperationScope leaf(vm);
    UniquedStringImpl* uid = instance->state->propertyCaches->nameOf(key).uid;
    if (Object* object = compiledObjectOrNull(base)) {
        nameExtraPropertiesStructure(vm, *object);
        JSValue value = readFieldGeneric(instance, object, uid);
        if (value || object->fieldNamed(object->state(), uid))
            return JSValue::encode(value);
        if (!object->hasExtraProperties()) {
            StructuralRead above = readAboveCompiledObject(instance, *object, uid);
            return JSValue::encode(above.presence == LeafPresence::Inherited ? above.value : JSValue());
        }
        PropertySlot slot(object, PropertySlot::InternalMethodType::VMInquiry, &vm);
        bool shouldCache = false;
        return JSValue::encode(getFromCompiledObject(instance, object, uid, slot, shouldCache));
    }
    JSObject* object = asObject(base);
    adoptSharedStructureIfFilled(instance, object);
    if (isFunctionThatListsNames(instance, object, uid)) {
        unsigned attributes;
        auto offset = object->structure()->getWithoutMaterializing(uid, attributes);
        if (!offset)
            return JSValue::encode(JSValue());
        if (!isValidOffset(*offset))
            return JSValue::encode(readAboveByChainWalk(instance, object, uid));
        return JSValue::encode(attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue ? JSValue() : object->getDirect(*offset));
    }
    StructuralRead read = readGeneric(object, uid);
    PropertyCaches& caches = *instance->state->propertyCaches;
    if (read.value && read.presence == LeafPresence::Own && object->type() == FinalObjectType && caches.shouldFile(object->structureID(), uid, SlotAccess::Read)) {
        if (Structure* structure = object->structure(); structure->isDictionary() && !structure->isUncacheableDictionary())
            flattenOnce(vm, object);
        caches.fileOwnPlainValueUnlessFiled(object, key);
    }
    return JSValue::encode(read.value);
}

static StructuralRead readAboveCompiledObject(Instance* instance, Object& object, UniquedStringImpl* uid)
{
    VM& vm = *instance->vm;
    if (isNeverCachedName(vm, uid) || isPreparedBeforeLookups(vm, uid) || hasPendingStars(object) || object.fieldNamed(object.state(), uid))
        return { };
    if (JSObject* extra = object.extraProperties()) {
        unsigned attributes;
        auto offset = extra->structure()->getWithoutMaterializing(uid, attributes);
        if (!offset || isValidOffset(*offset))
            return { };
    }
    ChainWalk walk = walkChain({ instance->globalObject, object.structure(), &object, ChainWalkMode::AllocatesNothing, ChainWalkUse::UsedAtOnce }, uid);
    if (walk.result == ChainWalkResult::Absent)
        return { jsUndefined(), LeafPresence::Absent };
    if (walk.result == ChainWalkResult::Unknown || walk.attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue || !isValidOffset(walk.offset))
        return { };
    JSValue value = valueAtOffset(walk.holder, walk.offset);
    return { value, value ? LeafPresence::Inherited : LeafPresence::TakeSlowPath };
}

static bool isHeldByCacheableDictionary(Structure* structure, UniquedStringImpl* uid)
{
    unsigned attributes;
    auto offset = structure->isUncacheableDictionary() ? std::nullopt : structure->getWithoutMaterializing(uid, attributes);
    return offset && isValidOffset(*offset);
}

static StructuralRead readAndCache(Instance* instance, JSObject* base, UniquedStringImpl* uid, bool& isDueForFiling)
{
    VM& vm = *instance->vm;
    PropertyCaches& caches = *instance->state->propertyCaches;
    Structure* structure = base->structure();
    const Slot* filedSlot = caches.findByKey(structure, uid, SlotAccess::Read);
    if (filedSlot) {
        if (StructuralRead read = readByFiledSlot(base, *filedSlot); read.value)
            return read;
    }
    bool shouldCache = !filedSlot && caches.shouldFile(structure->id(), uid, SlotAccess::Read);
    isDueForFiling = shouldCache;
    if (shouldCache && structure->isDictionary() && !structure->isUncacheableDictionary())
        flattenOnce(vm, base);
    bool canFile = !structure->isDictionary() || isHeldByCacheableDictionary(structure, uid);
    if (shouldCache && !canFile && !structure->hasBeenFlattenedBefore() && base->type() == FinalObjectType)
        return { };
    shouldCache = shouldCache && canFile;
    Object* object = compiledObjectOrNull(base);
    bool isNamespace = base->type() == ObjectType && isModuleNamespace(base);
    bool isOrdinary = !object && !isNamespace;
    if (isOrdinary && !shouldCache)
        return readGeneric(base, uid);

    PropertySlot slot(base, PropertySlot::InternalMethodType::VMInquiry, &vm);
    JSValue value;
    if (isOrdinary)
        value = getFromOrdinaryObject(instance, base, uid, slot);
    else if (object) {
        value = getFromCompiledObject(instance, object, uid, slot, shouldCache, ChainWalkUse::UsedAtOnce);
        if (!value && filedSlot)
            return readEmptyFieldByFiledSlot(*object, uid, *filedSlot);
        if (!value && !isDueForFiling)
            return readAboveCompiledObject(instance, *object, uid);
    } else {
        value = readModuleNamespaceExport(instance, uncheckedDowncast<ModuleNamespace>(base), uid);
        if (value)
            slot.setValue(base, 0, value);
    }
    if (!value)
        return { };
    if (shouldCache) {
        ReadQuery query { instance->globalObject, base, structure, uid, slot, ChainWalkMode::AllocatesNothing };
        PropertyAnswer answer = isNamespace ? classifyNamespaceRead(query) : classifyRead(query);
        if (answer.isCacheable())
            caches.cache({ structure, { uid, std::nullopt }, SlotAccess::Read }, answer);
        else if (!structure->isDictionary())
            return { };
    }
    return { value, slot.isUnset() ? LeafPresence::Absent : presenceIn(slot.slotBase(), base) };
}

static GetterSetter* findAndFileAccessorAboveCompiledObject(Instance* instance, Object& object, const CachedName& name)
{
    UniquedStringImpl* uid = name.uid;
    if (object.fieldNamed(object.state(), uid) || object.hasExtraProperties())
        return nullptr;
    Structure* structure = object.structure();
    ChainWalk walk = walkChain({ instance->globalObject, structure, &object, ChainWalkMode::AllocatesNothing }, uid);
    if (walk.result != ChainWalkResult::Found || !isValidOffset(walk.offset) || !(walk.attributes & PropertyAttribute::Accessor))
        return nullptr;
    auto* accessor = uncheckedDowncast<GetterSetter>(valueAtOffset(walk.holder, walk.offset).asCell());

    VM& vm = *instance->vm;
    PropertyCaches& caches = *instance->state->propertyCaches;
    if (!isNeverCachedName(vm, uid) && !isPreparedBeforeLookups(vm, uid) && caches.shouldFile(structure->id(), uid, SlotAccess::Read)) {
        PropertySlot slot(&object, PropertySlot::InternalMethodType::VMInquiry, &vm);
        slot.setCacheableGetterSlot(walk.holder, walk.attributes, accessor, walk.offset);
        ReadQuery query { instance->globalObject, &object, structure, uid, slot, ChainWalkMode::AllocatesNothing };
        PropertyAnswer answer = classifyRead(query);
        answerByGetterField(&object, structure, uid, answer);
        if (answer.isCacheable())
            caches.cache({ structure, name, SlotAccess::Read }, answer);
    }
    return accessor;
}

static GetterSetter* findAccessorByInquiry(Instance* instance, JSObject* base, UniquedStringImpl* uid)
{
    VM& vm = *instance->vm;
    DeferGCForAWhile deferGC(vm);
    DeferTerminationForAWhile deferTermination(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    PropertySlot slot(base, PropertySlot::InternalMethodType::VMInquiry, &vm);
    bool isFound = base->getPropertySlot(instance->globalObject, uid, slot);
    scope.assertNoException();
    return isFound && slot.isAccessor() ? slot.getterSetter() : nullptr;
}

static JSObject* holderOfElements(JSObject* object)
{
    Object* compiled = compiledObjectOrNull(object);
    return compiled ? extraPropertiesIfCreated(*compiled) : object;
}

static JSValue readSparseElement(JSObject* object, uint32_t index)
{
    if (!hasAnyArrayStorage(object->indexingType()) || (object->type() != ArrayType && object->type() != FinalObjectType))
        return { };
    SparseArrayValueMap* map = object->butterfly()->arrayStorage()->m_sparseMap.get();
    if (!map)
        return { };
    auto entry = map->find(index);
    if (entry == map->notFound() || entry->attributes() & PropertyAttribute::Accessor)
        return { };
    return entry->get();
}

static bool isPlainObjectWithoutElement(JSGlobalObject* globalObject, JSObject* object, JSObject* holder, uint32_t index)
{
    if (holder) {
        if (holder->type() != FinalObjectType || holder->structure()->typeInfo().interceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero() || holder->canGetIndexQuickly(index))
            return false;
        if (hasAnyArrayStorage(holder->indexingType())) {
            SparseArrayValueMap* map = holder->butterfly()->arrayStorage()->m_sparseMap.get();
            if (map && map->contains(index))
                return false;
        }
    }
    JSValue prototype = object->getPrototypeDirect();
    if (prototype.isNull())
        return true;
    ObjectPrototype* objectPrototype = globalObject->objectPrototype();
    return prototype == objectPrototype && globalObject->objectPrototypeChainIsSane() && objectPrototype->structure()->materializedPropertyTable();
}

template<typename CharacterType>
static NEVER_INLINE UniquedStringImpl* findNameEqualToLongRope(Instance* instance, const JSRopeString* rope)
{
    VMPropertyCaches& tables = instance->state->propertyCaches->tables();
    const unsigned length = rope->length();
    std::array<CharacterType, NameOfLongText::maxLength> buffer;
    const CharacterType* characters = nullptr;
    if constexpr (std::is_same_v<CharacterType, Latin1Character>) {
        unsigned lengthInPlace;
        characters = latin1CharactersInPlace(rope, lengthInPlace);
    }
    if (!characters) {
        if (!tryWriteRope(rope, buffer.data(), std::to_address(buffer.end())))
            return nullptr;
        characters = buffer.data();
    }
    UniquedStringImpl* name = tables.findNameOfLongText<CharacterType>(unsafeMakeSpan(characters, length));
    if (name)
        rope->resolveBySharing(*name);
    return name;
}

static ALWAYS_INLINE UniquedStringImpl* findNameOfLongKey(Instance* instance, const JSCell* key)
{
    if (!key->isString() || !uncheckedDowncast<JSString>(key)->isRope())
        return nullptr;
    auto* rope = uncheckedDowncast<JSRopeString>(key);
    const bool isWide = !rope->is8Bit();
    if (!NameOfLongText::isLength(rope->length(), isWide))
        return nullptr;
    VMPropertyCaches& tables = instance->state->propertyCaches->tables();
    if (isWide)
        return tables.shouldLookForNameOfLongText<char16_t>() ? findNameEqualToLongRope<char16_t>(instance, rope) : nullptr;
    return tables.shouldLookForNameOfLongText<Latin1Character>() ? findNameEqualToLongRope<Latin1Character>(instance, rope) : nullptr;
}

static KeyName nameOfKeyForLeaf(Instance* instance, JSCell* key, KeyAtomization atomization)
{
    bool wasAtom = atomOfKey(key);
    StringImpl* textBefore = key->isString() ? asString(key)->tryGetValueImpl() : nullptr;
    bool isWide = !wasAtom && key->isString() && !asString(key)->is8Bit();
    KeyName name = nameOfKeyWithoutAllocating(instance->globalObject, key, atomization);
    if (!wasAtom && key->isString() && name.kind == KeyNameKind::Name && name.uid != textBefore) {
        VMPropertyCaches& tables = instance->state->propertyCaches->tables();
        if (isWide)
            tables.rememberNameOfWideText(name.uid);
        else
            tables.rememberNameOfText(name.uid);
    }
    return name;
}

static LeafPresence findPresenceWithoutValue(Instance* instance, JSObject* base, UniquedStringImpl* uid)
{
    VM& vm = *instance->vm;
    Structure* structure = base->structure();
    if (isNeverCachedName(vm, uid) || isPreparedBeforeLookups(vm, uid))
        return LeafPresence::TakeSlowPath;
    JSObject* storage = base;
    if (Object* object = compiledObjectOrNull(base)) {
        if (hasPendingStars(*object))
            return LeafPresence::TakeSlowPath;
        if (const FieldData* field = object->fieldNamed(object->state(), uid)) {
            if (field->isPrivate() || field->flags & fieldMayExistWithoutStorage)
                return LeafPresence::TakeSlowPath;
            if (object->isInSlot(*field))
                return LeafPresence::Own;
        }
        storage = object->extraProperties();
    } else if (base->type() != FinalObjectType || structure->typeInfo().overridesGetOwnPropertySlot() || TypeInfo::hasStaticPropertyTable(base->inlineTypeFlags()))
        return LeafPresence::TakeSlowPath;
    if (storage) {
        unsigned attributes;
        auto offset = storage->structure()->getWithoutMaterializing(uid, attributes);
        if (!offset)
            return LeafPresence::TakeSlowPath;
        if (isValidOffset(*offset))
            return LeafPresence::Own;
    }
    switch (walkChain({ instance->globalObject, structure, base, ChainWalkMode::AllocatesNothing, ChainWalkUse::UsedAtOnce }, uid).result) {
    case ChainWalkResult::Unknown:
        return LeafPresence::TakeSlowPath;
    case ChainWalkResult::Absent:
        return LeafPresence::Absent;
    case ChainWalkResult::Found:
        return LeafPresence::Inherited;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTHasBeforeLoop, EncodedJSValue, (Instance* instance, JSCell* base, uint32_t key))
{
    if (!base->isObject())
        return JSValue::encode(JSValue());
    LeafOperationScope leaf(*instance->vm);
    UniquedStringImpl* uid = instance->state->propertyCaches->nameOf(key).uid;
    JSObject* object = asObject(base);
    LeafPresence presence = compiledObjectOrNull(base) ? LeafPresence::TakeSlowPath : readGeneric(object, uid).presence;
    if (presence == LeafPresence::TakeSlowPath)
        presence = findPresenceWithoutValue(instance, object, uid);
    return JSValue::encode(presence == LeafPresence::TakeSlowPath ? JSValue() : jsBoolean(presence != LeafPresence::Absent));
}

enum class LeafQuestion : uint8_t { Value, NamedValue, Presence };

static ALWAYS_INLINE bool isExpensiveToAtomize(const JSString& key)
{
    if (const StringImpl* text = key.tryGetValueImpl())
        return !text->is8Bit() && !text->isAtom();
    return !key.is8Bit() || !static_cast<const JSRopeString&>(key).isSubstring();
}

static StructuralRead readByKey(Instance* instance, JSCell* base, JSCell* key, LeafQuestion question)
{
    if (!base->isObject() || (question == LeafQuestion::NamedValue && key->isObject()))
        return { };
    JSObject* object = asObject(base);
    if (key->isString() && !object->structure()->isDictionary() && isExpensiveToAtomize(*asString(key)) && !instance->state->propertyCaches->tables().mayHaveNameEqualTo(instance->globalObject, object, *asString(key)))
        return { jsUndefined(), LeafPresence::Absent };
    UniquedStringImpl* longName = findNameOfLongKey(instance, key);
    const JSCell*& lastKeyWithoutAtom = instance->state->propertyCaches->tables().lastKeyWithoutAtomLike(key);
    KeyName name = longName ? KeyName { KeyNameKind::Name, longName } : nameOfKeyForLeaf(instance, key, lastKeyWithoutAtom == key ? KeyAtomization::Atomize : KeyAtomization::OnlyExisting);
    switch (name.kind) {
    case KeyNameKind::NotAName:
        return { };
    case KeyNameKind::HasNoAtom:
        lastKeyWithoutAtom = key;
        return hasOnlyOrdinaryLookupsOnChain(instance->globalObject, object, asString(key)) ? StructuralRead { jsUndefined(), LeafPresence::Absent } : StructuralRead { };
    case KeyNameKind::Index: {
        if (question == LeafQuestion::NamedValue)
            return { };
        JSObject* holder = holderOfElements(object);
        JSValue value = holder ? holder->tryGetIndexQuickly(name.index) : JSValue();
        if (!value && holder)
            value = readSparseElement(holder, name.index);
        const StringImpl* text = key->isString() ? asString(key)->tryGetValueImpl() : nullptr;
        const bool slowPathAtomizesKey = text && !text->isAtom();
        if (!value && !slowPathAtomizesKey && isPlainObjectWithoutElement(instance->globalObject, object, holder, name.index))
            return { jsUndefined(), LeafPresence::Absent };
        if (!value && object->type() == ArrayType && !hasAnyArrayStorage(object->indexingType()) && object->structure()->hasPristineElements())
            return { jsUndefined(), LeafPresence::Absent };
        return { value, value ? LeafPresence::Own : LeafPresence::TakeSlowPath };
    }
    case KeyNameKind::Name: {
        if (key->isObject()) {
            if (StructuralRead read = readGeneric(object, name.uid); read.presence != LeafPresence::TakeSlowPath)
                return read;
        }
        bool isDueForFiling = false;
        StructuralRead read = readAndCache(instance, object, name.uid, isDueForFiling);
        if (question == LeafQuestion::Presence && read.presence == LeafPresence::TakeSlowPath && !isDueForFiling)
            read.presence = findPresenceWithoutValue(instance, object, name.uid);
        return read;
    }
    }
    RELEASE_ASSERT_NOT_REACHED();
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTGetByValGeneric, EncodedJSValue, (Instance* instance, JSCell* base, JSCell* key))
{
    LeafOperationScope leaf(*instance->vm);
    return JSValue::encode(readByKey(instance, base, key, LeafQuestion::Value).value);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTGetNamedByValGeneric, EncodedJSValue, (Instance* instance, JSCell* base, JSCell* key))
{
    LeafOperationScope leaf(*instance->vm);
    return JSValue::encode(readByKey(instance, base, key, LeafQuestion::NamedValue).value);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTInByValGeneric, size_t, (Instance* instance, JSCell* base, JSCell* key))
{
    LeafOperationScope leaf(*instance->vm);
    return static_cast<size_t>(readByKey(instance, base, key, LeafQuestion::Presence).presence);
}

static bool hasCompiledStructureAtHand(VM& vm)
{
    Allocator allocator = vm.compiledStructureSpace<SubspaceAccess::OnMainThread>()->allocatorFor(sizeof(CompiledStructure), AllocatorForMode::AllocatorIfExists);
    return allocator && !std::bit_cast<FreeList*>(std::bit_cast<char*>(allocator.localAllocator()) + LocalAllocator::offsetOfFreeList())->allocationWillFail();
}

static LeafAnswer createFieldOfCompiledObject(Instance* instance, Object& object, const FieldData& field, UniquedStringImpl* uid, JSValue value)
{
    VM& vm = *instance->vm;
    const CompiledStructure& structure = object.compiledStructure();
    if (uid->isSymbol() || structure.mayBePrototype() || !structure.flags().contains(CompiledStructure::Flag::HasOnlyFieldsBelowObjectPrototype))
        return LeafAnswer::TakeSlowPath;
    PropertyCaches& caches = *instance->state->propertyCaches;
    if (!hasCompiledStructureAtHand(vm) || !canCreateFieldInSlot(vm, object, field) || !caches.tables().addFilterAndCheckStoreCreatesOwnField(instance->globalObject, object, field.name))
        return LeafAnswer::TakeSlowPath;
    if (caches.shouldFile(structure.id(), uid, SlotAccess::Store))
        return LeafAnswer::TakeSlowPath;
    return tryCreateField(vm, object.state(), object, field, value) ? LeafAnswer::Yes : LeafAnswer::TakeSlowPath;
}

static bool beginsDictionaryOfExtraProperties(Instance* instance, JSObject* extra, UniquedStringImpl* uid)
{
    VM& vm = *instance->vm;
    Structure* structure = extra ? extra->structure() : instance->realm.emptyExtraPropertiesStructure;
    unsigned attributes;
    auto offset = structure->getWithoutMaterializing(uid, attributes);
    if (uid->isSymbol() || !offset || isValidOffset(*offset) || repeatsPropertyAddition(structure, uid))
        return false;
    return hasStructureAtHand(vm) && hasCompiledStructureAtHand(vm) && !firstAdditionsOf(*instance->state).recordAddition(structure, uid);
}

static LeafAnswer putToCompiledObject(Instance* instance, Object* object, UniquedStringImpl* uid, JSValue value)
{
    VM& vm = *instance->vm;
    PropertyCaches& caches = *instance->state->propertyCaches;
    Structure* structure = object->structure();
    bool isSpelledByProgram = identifiersOf(*instance).numberOf(uid).has_value();
    const FieldData* field = isSpelledByProgram ? object->fieldNamed(object->state(), uid) : nullptr;
    if (!field) {
        using Flag = Object::ExtraPropertyStoreFlag;
        JSObject* extra = object->extraProperties();
        bool canHaveSlot = true;
        bool isKnownToBeAbsent = false;
        if (Structure* extraStructure = extra ? extra->structure() : nullptr; extraStructure && extraStructure->isDictionary()) {
            unsigned attributes;
            auto offset = extraStructure->isUncacheableDictionary() ? std::nullopt : extraStructure->getWithoutMaterializing(uid, attributes);
            canHaveSlot = offset && isValidOffset(*offset);
            isKnownToBeAbsent = offset && !isValidOffset(*offset);
        }
        OptionSet<Flag> flags { Flag::IsKnownNotToBeField };
        if (canHaveSlot && !caches.findByKey(structure, uid, SlotAccess::Store)) {
            if (isSpelledByProgram || !beginsDictionaryOfExtraProperties(instance, extra, uid))
                return LeafAnswer::TakeSlowPath;
            countEvent(vm, RuntimeCounterID::ExtraPropertyDictionaries);
            flags.add({ Flag::BeginsDictionary, Flag::IsKnownToBeAbsent });
        }
        if (isKnownToBeAbsent)
            flags.add(Flag::IsKnownToBeAbsent);
        if (!isSpelledByProgram)
            flags.add(Flag::IsMadeAtRunTime);
        auto stored = object->tryStoreExtraProperty(vm, uid, value, flags);
        return stored.kind == Object::ExtraPropertyStore::NotHandled ? LeafAnswer::TakeSlowPath : LeafAnswer::Yes;
    }
    if (field->flags & (fieldIsReadOnly | fieldIsAccessor) || field->slot.representation() == SlotRepresentation::DeferredClosure || value.isObject() || object->hasFlagsInOrderWord())
        return LeafAnswer::TakeSlowPath;
    if (!object->readInline(*field))
        return createFieldOfCompiledObject(instance, *object, *field, uid, value);
    if (!object->tryStore(vm, *field, value))
        return LeafAnswer::TakeSlowPath;
    if (!caches.findByKey(structure, uid, SlotAccess::Store) && caches.shouldFile(structure->id(), uid, SlotAccess::Store)) {
        PutPropertySlot slot(object, true);
        caches.cache({ structure, { uid, std::nullopt }, SlotAccess::Store }, classifyCompiledObjectStore({ instance->globalObject, object, structure, uid, slot, PutMode::Strict }, *object));
    }
    return LeafAnswer::Yes;
}

static void cacheStore(Instance* instance, JSObject* object, Structure* structureBefore, UniquedStringImpl* uid, const PutPropertySlot& slot)
{
    if (object->structure() != structureBefore && (structureBefore->isDictionary() || object->structure()->isDictionary()))
        return;
    if (structureBefore->isUncacheableDictionary() || (structureBefore->isDictionary() && (slot.type() != PutPropertySlot::ExistingProperty || isNeverCachedName(*instance->vm, uid))))
        return;
    PropertyCaches& caches = *instance->state->propertyCaches;
    if (!caches.findByKey(structureBefore, uid, SlotAccess::Store))
        caches.cache({ structureBefore, { uid, std::nullopt }, SlotAccess::Store }, classifyStore({ instance->globalObject, object, structureBefore, uid, slot, PutMode::Strict }));
}

bool hasStructureAtHand(VM& vm)
{
    Allocator allocator = vm.structureSpace().allocatorFor(sizeof(Structure), AllocatorForMode::AllocatorIfExists);
    return !std::bit_cast<FreeList*>(std::bit_cast<char*>(allocator.localAllocator()) + LocalAllocator::offsetOfFreeList())->allocationWillFail();
}

static LeafAnswer putToFinalObject(Instance* instance, JSObject* object, UniquedStringImpl* uid, JSValue value)
{
    VM& vm = *instance->vm;
    Structure* structure = object->structure();
    if (structure->mayBePrototype() || structure->mayHaveImmutableProperties() || !object->canPerformFastPutInlineExcludingProto())
        return LeafAnswer::TakeSlowPath;
    PutPropertySlot slot(object, true);
    if (Structure* next = structure->trySingleTransition(); next && next->transitionPropertyName() == uid && next->transitionKind() == TransitionKind::PropertyAddition && !next->transitionPropertyAttributes() && next->outOfLineCapacity() == structure->outOfLineCapacity()) {
        object->putDirectOffset(vm, next->transitionOffset(), value);
        object->setStructure(vm, next);
        slot.setNewProperty(object, next->transitionOffset());
        cacheStore(instance, object, structure, uid, slot);
        return LeafAnswer::Yes;
    }
    unsigned attributes;
    auto offset = structure->getWithoutMaterializing(uid, attributes);
    if (!offset)
        return LeafAnswer::TakeSlowPath;
    if (isValidOffset(*offset)) {
        if (attributes & PropertyAttribute::ReadOnlyOrAccessorOrCustomAccessorOrValue || structure->isWatchingReplacement())
            return LeafAnswer::TakeSlowPath;
        object->putDirectOffset(vm, *offset, value);
        slot.setExistingProperty(object, *offset);
        if (instance->state->propertyCaches->shouldFile(structure->id(), uid, SlotAccess::Store))
            cacheStore(instance, object, structure, uid, slot);
        return LeafAnswer::Yes;
    }
    if (!structure->isStructureExtensible())
        return LeafAnswer::TakeSlowPath;
    bool repeatsAddition = repeatsPropertyAddition(structure, uid);
    if (!repeatsAddition && !hasStructureAtHand(vm))
        return LeafAnswer::TakeSlowPath;
    if (!repeatsAddition) {
        FirstAdditions& additions = firstAdditionsOf(*instance->state);
        if ((structure->hasBeenDictionary() || !hasFewEnoughNamesToBeFilled(structure) || !additions.mayBeginToFill(object)) && !additions.shouldMakeStructure(structure, uid))
            object->convertToDictionary(vm);
    }
    object->putDirect(vm, uid, value, slot);
    if (repeatsAddition)
        cacheStore(instance, object, structure, uid, slot);
    return LeafAnswer::Yes;
}

static LeafAnswer putToGlobalObjectThroughItsProxy(Instance* instance, JSObject* proxy, JSCell* key, UniquedStringImpl* uid, JSValue value)
{
    JSGlobalObject* target = instance->globalObject;
    if (proxy != target->globalThis())
        return LeafAnswer::TakeSlowPath;
    Structure* structure = target->structure();
    const Slot* filed = instance->state->propertyCaches->findByKey(structure, uid, SlotAccess::Store);
    if (!filed || !filed->has(Slot::isOwn) || (filed->kind != Slot::Kind::Value && filed->kind != Slot::Kind::FarValue))
        return LeafAnswer::TakeSlowPath;
    PropertyOffset offset = filed->offsetInStorage();
    target->putDirectOffset(*instance->vm, offset, value);
    if (!key->isObject() && proxy->classInfo() == JSGlobalProxy::info() && uncheckedDowncast<JSGlobalProxy>(proxy)->target() == target) {
        auto placesForStores = instance->keyedValuePlaces().last<KeyedValuePlace::numberOfPlacesPerAccess>();
        placesForStores[KeyedValuePlace::offsetFor(key, proxy->structureID()) >> KeyedValuePlace::sizeShift] = { key, structure->id().bits() + KeyedValuePlace::globalObjectBit, { Slot::wordIndexFor(offset) } };
    }
    return LeafAnswer::Yes;
}

static bool tryReplaceSparseElement(VM& vm, SparseArrayValueMap* map, uint32_t index, JSValue value)
{
    if (!map)
        return false;
    auto found = map->find(index);
    if (found == map->notFound() || found->attributes())
        return false;
    SparseArrayValueMap::entryFor(found).asValue().set(vm, map, value);
    return true;
}

static bool tryReplaceElement(VM& vm, JSObject* object, uint32_t index, JSValue value)
{
    Object* compiled = compiledObjectOrNull(object);
    if (!compiled)
        return object->trySetIndexQuickly(vm, index, value);
    if (compiled->isNotExtensible() || compiled->structure()->mayBePrototype())
        return false;
    JSObject* holder = extraPropertiesIfCreated(*compiled);
    if (!holder || !is<JSFinalObject>(holder) || holder->inSparseIndexingMode() || isCopyOnWrite(holder->indexingMode()) || holder->structure()->hasImmutableIndexedProperties())
        return false;
    const IndexingType shape = holder->indexingType();
    if (!holder->canGetIndexQuickly(index))
        return hasAnyArrayStorage(shape) && tryReplaceSparseElement(vm, holder->butterfly()->arrayStorage()->m_sparseMap.get(), index, value);
    const bool needsConversion = (hasInt32(shape) && !value.isInt32()) || (hasDouble(shape) && (!value.isNumber() || std::isnan(value.asNumber())));
    return !needsConversion && holder->trySetIndexQuickly(vm, index, value);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTPutByValGeneric, size_t, (Instance* instance, JSCell* base, JSCell* key, EncodedJSValue encodedValue))
{
    LeafOperationScope leaf(*instance->vm);
    JSValue value = JSValue::decode(encodedValue);
    LeafAnswer answer = LeafAnswer::TakeSlowPath;
    KeyName name;
    if (base->isObject()) {
        UniquedStringImpl* longName = findNameOfLongKey(instance, key);
        name = longName ? KeyName { KeyNameKind::Name, longName } : nameOfKeyForLeaf(instance, key, KeyAtomization::Atomize);
    }
    if (name.kind == KeyNameKind::Index && tryReplaceElement(*instance->vm, asObject(base), name.index, value))
        answer = LeafAnswer::Yes;
    else if (name.kind == KeyNameKind::Name && base->type() == FinalObjectType)
        answer = putToFinalObject(instance, asObject(base), name.uid, value);
    else if (name.kind == KeyNameKind::Name && base->type() == GlobalProxyType)
        answer = putToGlobalObjectThroughItsProxy(instance, asObject(base), key, name.uid, value);
    else if (Object* object = name.kind == KeyNameKind::Name ? compiledObjectOrNull(base) : nullptr)
        answer = putToCompiledObject(instance, object, name.uid, value);
    return static_cast<size_t>(answer);
}

static JSString* functionSourceForKey(VM& vm, JSCell* key)
{
    if (key->type() != SlimClosureType)
        return nullptr;
    Structure* structure = key->structure();
    JSValue toPrimitive = structure->cachedSpecialProperty(CachedSpecialPropertyKey::ToPrimitive);
    JSValue toString = structure->cachedSpecialProperty(CachedSpecialPropertyKey::ToString);
    if (!toPrimitive || !toPrimitive.isUndefined() || !toString)
        return nullptr;
    auto* function = dynamicDowncast<JSFunction>(toString);
    if (!function || !function->isHostFunction() || function->nativeFunction() != toTagged(NativeFunction(functionProtoFuncToString)))
        return nullptr;
    return CompiledCallee::functionStringIfCreated(vm, asObject(key));
}

static constexpr unsigned maxIndexLength = 10;

static NEVER_INLINE std::optional<uint32_t> indexOfShortRope(const JSString& rope)
{
    ASSERT(rope.isRope() && rope.length() <= maxIndexLength && rope.is8Bit());
    std::array<Latin1Character, 2 * sizeof(uint64_t) + maxIndexLength> buffer;
    unsigned length;
    const Latin1Character* characters = latin1CharactersInPlace(&rope, length);
    if (!characters) {
        if (!tryWriteRope(&rope, buffer.data(), std::to_address(buffer.end())))
            return std::nullopt;
        characters = buffer.data();
    }
    return parseIndex(unsafeMakeSpan(characters, rope.length()));
}

static bool mayBeginWithDigit(const JSString* string)
{
    if (string->isSubstring()) {
        auto* part = static_cast<const JSRopeString*>(string);
        return isASCIIDigit(part->substringBase()->tryGetValueImpl()->at(part->substringOffset()));
    }
    JSRopeString::LeafIterator pieces(string);
    while (!pieces.isAtEnd()) {
        StringView piece = pieces.next();
        if (!piece.isEmpty())
            return isASCIIDigit(piece[0]);
    }
    return true;
}

static std::optional<StringImpl*> tryFindAtomOfShortWidePart(const JSString& string)
{
    if (!string.isSubstring())
        return std::nullopt;
    auto& part = static_cast<const JSRopeString&>(string);
    std::array<Latin1Character, SharedPart::maxLength> buffer;
    std::optional characters = latin1CharactersOf(StringView { *part.substringBase()->tryGetValueImpl() }.substring(part.substringOffset(), part.length()), buffer);
    if (!characters)
        return std::nullopt;
    RefPtr<AtomStringImpl> atom = AtomStringImpl::lookUp(*characters);
    if (atom)
        part.resolveBySharing(*atom);
    return atom.get();
}

KeyName nameOfKeyWithoutAllocating(JSGlobalObject* globalObject, JSCell* key, KeyAtomization atomization)
{
    if (key->isSymbol()) {
        SymbolImpl& uid = asSymbol(key)->uid();
        return uid.isPrivate() || key->perCellBit() ? KeyName { } : KeyName { KeyNameKind::Name, &uid };
    }
    if (!key->isString()) {
        key = functionSourceForKey(globalObject->vm(), key);
        if (!key || !atomOfKey(key))
            return { };
    }
    JSString* string = asString(key);
    StringImpl* text = string->tryGetValueImpl();
    bool isRope = !text;
    if (isRope && string->length() <= maxIndexLength && string->is8Bit()) {
        if (std::optional<uint32_t> index = indexOfShortRope(*string))
            return { KeyNameKind::Index, nullptr, *index };
    }
    if (isRope || !text->isAtom()) {
        if (string->length() > JSString::maxLengthForOnStackResolve)
            return { };
        bool isIndex = text && parseIndex(*text);
        if (!isIndex) {
            bool atomizes = atomization == KeyAtomization::Atomize || (text && Image::isBackedByStaticData(*text));
            if (std::optional<StringImpl*> atom = atomizes || !isRope || string->is8Bit() ? std::nullopt : tryFindAtomOfShortWidePart(*string))
                text = *atom;
            else
                text = atomizes ? string->toAtomString(globalObject).data : string->toExistingAtomString(globalObject).data;
        }
        if (!text)
            return { isRope && string->length() <= maxIndexLength && mayBeginWithDigit(string) ? KeyNameKind::NotAName : KeyNameKind::HasNoAtom };
    }
    if (std::optional<uint32_t> index = parseIndex(*text))
        return { KeyNameKind::Index, nullptr, *index };
    if (text == Identifiers::underscoreProtoAtom().impl())
        return { };
    return { KeyNameKind::Name, static_cast<UniquedStringImpl*>(text) };
}

std::optional<uint32_t> indexOfKey(JSValue key)
{
    if (std::optional<uint32_t> index = key.tryGetAsUint32Index())
        return index;
    StringImpl* text = key.isString() ? asString(key)->tryGetValueImpl() : nullptr;
    return text ? parseIndex(*text) : std::nullopt;
}

std::optional<Identifier> nameForKeyedCache(JSGlobalObject* globalObject, JSValue key)
{
    if (key.isSymbol()) {
        if (key.asCell()->perCellBit())
            return std::nullopt;
        return Identifier::fromUid(asSymbol(key)->privateName());
    }
    if (!key.isString())
        return std::nullopt;
    auto existingAtomString = asString(key)->toExistingAtomString(globalObject);
    if (!existingAtomString || parseIndex(*existingAtomString.data))
        return std::nullopt;
    return Identifier::fromUid(globalObject->vm(), existingAtomString.data);
}

std::optional<Identifier> nameOfShortArray(Instance* instance, JSValue key)
{
    if (!key.isCell() || key.asCell()->type() != ArrayType)
        return std::nullopt;
    JSArray* array = uncheckedDowncast<JSArray>(key.asCell());
    unsigned length = array->length();
    if (!hasInt32(array->indexingType()) || length < 2 || length > ShortArrayName::mostElements || !array->isToPrimitiveFastAndNonObservable())
        return std::nullopt;
    static constexpr unsigned bitsOfElement = 16;
    static_assert(ShortArrayName::mostElements * bitsOfElement == 64);
    std::span<const WriteBarrier<Unknown>> elements { array->butterfly()->contiguousInt32().data(), length };
    uint64_t packed = 0;
    for (const WriteBarrier<Unknown>& element : elements) {
        uint64_t number = JSValue::encode(element.get()) - JSValue::NumberTag;
        if (number >= (1u << bitsOfElement) - 1)
            return std::nullopt;
        packed = packed << bitsOfElement | (number + 1);
    }
    ShortArrayName& place = instance->state->propertyCaches->placeOfShortArray(packed);
    if (place.elements != packed) {
        StringBuilder string;
        for (const WriteBarrier<Unknown>& element : elements)
            string.append(string.isEmpty() ? ""_s : ","_s, element.get().asInt32());
        place.name = string.toAtomString().impl();
        place.elements = packed;
    }
    return Identifier::fromUid(*instance->vm, place.name.get());
}

Identifier toPropertyKey(Instance* instance, JSValue key)
{
    if (std::optional<Identifier> name = nameOfShortArray(instance, key))
        return WTF::move(*name);
    auto scope = DECLARE_THROW_SCOPE(*instance->vm);
    if (compiledObjectOrNull(key)) [[unlikely]] {
        key = primitiveKeyIfKnown(instance, key);
        RETURN_IF_EXCEPTION(scope, { });
    }
    RELEASE_AND_RETURN(scope, key.toPropertyKey(instance->globalObject));
}

void checkNameGivenByBuiltinFunction(JSGlobalObject* globalObject, JSCell* function, JSValue name)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    const Image* image = vm.aotState().image;
    if (!image || !image->takesNamesFromTables() || !function->isCallable())
        return;
    if (name.isString()) {
        auto text = asString(name)->value(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        if (startsWith(text, "function "_s) && contains(text, "[native code]"_s))
            return;
    }
    JSObject* prototype = globalObject->objectPrototype();
    bool isMember = false;
    prototype->structure()->forEachProperty(vm, [&](const PropertyTableEntry& entry) {
        isMember = prototype->getDirect(entry.offset()) == JSValue(function);
        return !isMember;
    });
    if (isMember)
        throwTypeError(globalObject, scope, nameOfChangedBuiltinFunctionMessage().impl());
}

UniquedStringImpl* atomOfKey(JSValue key)
{
    StringImpl* text = key.isString() ? asString(key)->tryGetValueImpl() : nullptr;
    return text && text->isAtom() ? static_cast<UniquedStringImpl*>(text) : nullptr;
}

UniquedStringImpl* uidOfKey(JSCell* key)
{
    return key->isSymbol() ? &asSymbol(key)->uid() : atomOfKey(key);
}

static std::optional<RefPtr<AtomStringImpl>> findAtomEqualTo(JSGlobalObject* globalObject, JSString* string)
{
    if (string->tryGetValueImpl())
        return RefPtr<AtomStringImpl>(string->toExistingAtomString(globalObject).data);
    auto lookUp = [&]<typename Character>(Vector<Character>&& characters) -> std::optional<RefPtr<AtomStringImpl>> {
        if (!characters.tryGrow(string->length()))
            return std::nullopt;
        string->resolveToBuffer(characters.mutableSpan());
        return AtomStringImpl::lookUp(characters.span());
    };
    return string->is8Bit() ? lookUp(Vector<Latin1Character>()) : lookUp(Vector<char16_t>());
}

static bool areLongTextsEqual(StringView first, StringView second)
{
    if (first.is8Bit() != second.is8Bit())
        return first == second;
    return first.is8Bit() ? equalSpans(first.span8(), second.span8()) : equalSpans(first.span16(), second.span16());
}

static bool isEqualToName(JSString* string, const UniquedStringImpl& name)
{
    StringView rest { name };
    for (JSRopeString::LeafIterator pieces(string); !pieces.isAtEnd();) {
        StringView piece = pieces.next();
        if (!areLongTextsEqual(piece, rest.left(piece.length())))
            return false;
        rest = rest.substring(piece.length());
    }
    return true;
}

static bool mayHaveFieldWithNameOfLength(const Object& object, unsigned length)
{
    const ImageText& text = object.instance().program->text();
    return std::ranges::any_of(object.layout().fields(), [&](const FieldData& field) {
        StringID name = text.identifier(field.name).text();
        return name && text.view(name).length() == length;
    });
}

static bool hasOrdinaryLookups(JSObject* object)
{
    Structure* structure = object->structure();
    return !TypeInfo::overridesGetOwnPropertySlot(object->inlineTypeFlags()) && !TypeInfo::hasStaticPropertyTable(object->inlineTypeFlags()) && !structure->typeInfo().overridesGetPrototype() && !structure->isCompiledStructure();
}

std::optional<UniquedStringImpl*> findNameEqualToLongString(JSValue base, JSValue key, bool checksPrototypes)
{
    if (!key.isString() || asString(key)->length() <= JSString::maxLengthForOnStackResolve || !base.isObject() || atomOfKey(key))
        return std::nullopt;
    JSString* string = asString(key);
    VM& vm = string->vm();
    JSGlobalObject* globalObject = asObject(base)->globalObject();
    unsigned length = string->length();
    uint64_t remainingNames = length / 16;
    UniquedStringImpl* nameWithSameLength = nullptr;
    std::optional<RefPtr<AtomStringImpl>> atom;
    for (JSObject* object = asObject(base); object; object = checksPrototypes ? object->getPrototypeDirect().getObject() : nullptr) {
        JSObject* holder = object;
        if (Object* compiled = compiledObjectOrNull(object)) {
            if (mayHaveFieldWithNameOfLength(*compiled, length) || hasPendingStars(*compiled))
                return std::nullopt;
            holder = compiled->extraProperties();
            if (!holder)
                continue;
        }
        if (!hasOrdinaryLookups(holder))
            return std::nullopt;
        Structure* structure = holder->structure();
        if (!atom) {
            unsigned numberOfNames = structure->isDictionary() ? structure->dictionaryPropertyCount() : numberOfSlotsForMaxOffset(structure->maxOffset(), structure->inlineCapacity());
            bool needsHash = numberOfNames > remainingNames;
            if (!needsHash) {
                remainingNames -= numberOfNames;
                structure->forEachPropertyConcurrently([&](const PropertyTableEntry& entry) {
                    UniquedStringImpl* name = entry.key();
                    if (name->length() != length || name->isSymbol() || name == nameWithSameLength)
                        return true;
                    needsHash = !!nameWithSameLength;
                    if (!needsHash)
                        nameWithSameLength = name;
                    return !needsHash;
                });
            }
            if (!needsHash)
                continue;
            atom = findAtomEqualTo(globalObject, string);
            if (!atom)
                return std::nullopt;
            if (*atom && atom->get() == nameWithSameLength)
                return nameWithSameLength;
        }
        if (*atom && isValidOffset(structure->get(vm, PropertyName(atom->get()))))
            return atom->get();
    }
    if (atom || !nameWithSameLength)
        return nullptr;
    countEvent(vm, RuntimeCounterID::LongKeysComparedWithNames);
    if (!isEqualToName(string, *nameWithSameLength))
        return nullptr;
    if (string->isRope()) {
        if (string->is8Bit() == nameWithSameLength->is8Bit())
            static_cast<const JSRopeString*>(string)->resolveBySharing(*nameWithSameLength);
        return nameWithSameLength;
    }
    VMState::KeysComparedLastWithLongNames& comparedLast = vm.aotState().keysComparedLastWithLongNames;
    if (uint64_t version = vm.heap.mutatorExecutionVersion(); std::exchange(comparedLast.versionOfHeap, version) != version)
        comparedLast.byName.clear();
    auto added = comparedLast.byName.add(nameWithSameLength, string);
    if (!added.isNewEntry && std::exchange(added.iterator->value, string) == string) {
        comparedLast.byName.remove(added.iterator);
        string->toExistingAtomString(globalObject);
    }
    return nameWithSameLength;
}

static bool findsOnlyAtomNames(JSObject* object)
{
    if (Object* compiled = compiledObjectOrNull(object))
        return !hasPendingStars(*compiled) && !compiled->structure()->typeInfo().overridesGetPrototype();
    return hasOrdinaryLookups(object);
}

bool hasOnlyOrdinaryLookupsOnChain(JSObject* base)
{
    for (JSObject* object = base; object; object = object->getPrototypeDirect().getObject()) {
        if (!findsOnlyAtomNames(object))
            return false;
    }
    return true;
}

template<typename CharacterType>
static NEVER_INLINE bool isRopeEqualToNameOfImage(const ImageText& text, JSString* rope)
{
    ASSERT(rope->isRope() && rope->length() <= JSString::maxLengthForOnStackResolve);
    std::array<CharacterType, JSString::maxLengthForOnStackResolve> buffer;
    std::span<CharacterType> characters = std::span { buffer }.first(rope->length());
    rope->resolveToBuffer(characters);
    return !!text.atomOfText(StringView { characters }, StringHasher::computeHashAndMaskTop8Bits(std::span<const CharacterType> { characters }));
}

// True also for a rope that is too long to tell. A name of the image that the key is equal to has its atom from here on.
static bool mayBeEqualToNameOfImage(const ImageText& text, JSString* key)
{
    if (StringImpl* flat = key->tryGetValueImpl())
        return !!text.atomOfText(StringView(*flat), flat->hash());
    if (key->length() > JSString::maxLengthForOnStackResolve) [[unlikely]]
        return true;
    return key->is8Bit() ? isRopeEqualToNameOfImage<Latin1Character>(text, key) : isRopeEqualToNameOfImage<char16_t>(text, key);
}

bool hasOnlyOrdinaryLookupsOnChain(JSGlobalObject*, JSObject* base, JSString* keyWithoutAtom)
{
    const Image* asked = nullptr;
    for (JSObject* object = base; object; object = object->getPrototypeDirect().getObject()) {
        if (!findsOnlyAtomNames(object))
            return false;
        Object* compiled = compiledObjectOrNull(object);
        const Image* image = compiled ? compiled->instance().program : nullptr;
        if (!image || image == asked)
            continue;
        // The fields of a compiled object are names of its image, and such a name has no atom before something asks for it.
        if (mayBeEqualToNameOfImage(image->text(), keyWithoutAtom))
            return false;
        asked = image;
    }
    return true;
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
