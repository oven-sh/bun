/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTSchemaRuntimeOperations.h"

#if ENABLE(AOT)

#include "AOTAssignmentPlans.h"
#include "AOTBuiltinFamilyState.h"
#include "AOTBuiltinOperationSupport.h"
#include "AOTInstance.h"
#include "AOTModuleNamespace.h"
#include "AOTNativeHelpers.h"
#include "AOTObject.h"
#include "AOTObjectInternal.h"
#include "AOTObjectModel.h"
#include "AOTObjectModelCaches.h"
#include "AOTOperationArguments.h"
#include "AOTOperationScope.h"
#include "AOTPendingStars.h"
#include "AOTPropertyCachesAnswers.h"
#include "AOTPropertyListCache.h"
#include "AOTPropertyWalkInlines.h"
#include "AOTRuntimeHooks.h"
#include "AOTRuntimeReporter.h"
#include "AOTStaleAnswers.h"
#include "AOTState.h"
#include "AOTVector.h"
#include "DeferGC.h"
#include "DeferTermination.h"
#include "GetterSetter.h"
#include "InternalFieldTuple.h"
#include "JSArrayInlines.h"
#include "JSCInlines.h"
#include "JSCellButterfly.h"
#include "ObjectConstructor.h"
#include "ObjectConstructorInlines.h"
#include "ObjectInitializationScope.h"
#include "ObjectPrototype.h"
#include "ObjectPrototypeInlines.h"
#include <algorithm>
#include <array>

namespace JSC { namespace AOT {

using Typed::OwnKeysKind;

namespace {

enum class OwnPropertyList : uint8_t { Values, Entries, FlatEntries };

} // anonymous namespace

static BuiltinID engineFunctionFor(OwnKeysKind kind)
{
    switch (kind) {
    case OwnKeysKind::Keys:
        return Builtins::ObjectKeys;
    case OwnKeysKind::Names:
        return Builtins::ObjectGetOwnPropertyNames;
    case OwnKeysKind::Symbols:
        return Builtins::ObjectGetOwnPropertySymbols;
    case OwnKeysKind::All:
        return Builtins::ReflectOwnKeys;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static JSArray* tryCreateFlatEntriesArray(JSGlobalObject* globalObject, unsigned count, const Invocable<JSValue(unsigned)> auto& keyAt, const Invocable<JSValue(unsigned)> auto& valueAt)
{
    VM& vm = globalObject->vm();
    if (count > MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH / 2 || globalObject->isHavingABadTime())
        return nullptr;
    JSArray* entries = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), count * 2);
    if (!entries)
        return nullptr;
    auto elements = entries->butterfly()->contiguous();
    for (unsigned index = 0; index < count; ++index) {
        JSValue value = valueAt(index);
        if (!value)
            return nullptr;
        elements.at(entries, index * 2).set(vm, entries, keyAt(index));
        elements.at(entries, index * 2 + 1).set(vm, entries, value);
    }
    return entries;
}

static JSArray* tryListKeysAsCreated(JSGlobalObject* globalObject, Object& compiled, JSObject* extra, OwnKeysKind kind)
{
    VM& vm = globalObject->vm();
    if (kind == OwnKeysKind::Symbols || (extra && hasAnyArrayStorage(extra->indexingType())))
        return nullptr;
    State& state = compiled.state();
    unsigned endOfIndices = extra && hasIndexedProperties(extra->indexingType()) ? extra->butterfly()->publicLength() : 0;
    size_t maxNumberOfKeys = compiled.keyOrder(state).size() + (extra ? extra->structure()->propertyTableInOrderOfAddition(vm)->size() : 0);
    for (unsigned index = 0; index < endOfIndices; ++index)
        maxNumberOfKeys += extra->canGetIndexQuickly(index);
    if (maxNumberOfKeys >= MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH)
        return nullptr;
    JSArray* list = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), static_cast<unsigned>(maxNumberOfKeys));
    if (!list)
        return nullptr;
    auto elements = list->butterfly()->contiguous();
    unsigned numberOfKeys = 0;
    for (unsigned index = 0; index < endOfIndices; ++index) {
        if (extra->canGetIndexQuickly(index))
            elements.at(list, numberOfKeys++).set(vm, list, vm.numericStrings.addJSString(vm, static_cast<int>(index)));
    }
    KeysListed listed = kind == OwnKeysKind::All ? KeysListed::StringsAndSymbols : KeysListed::Strings;
    forEachOwnKey(vm, state, compiled, listed, kind == OwnKeysKind::Keys ? DontEnumPropertiesMode::Exclude : DontEnumPropertiesMode::Include, [&](UniquedStringImpl* name) ALWAYS_INLINE_LAMBDA {
        JSCell* key = name->isSymbol() ? static_cast<JSCell*>(Symbol::create(vm, static_cast<SymbolImpl&>(*name))) : jsOwnedStringKeepingImpl(vm, String(name));
        elements.at(list, numberOfKeys++).set(vm, list, key);
    });
    list->butterfly()->setPublicLength(numberOfKeys);
    return list;
}

static JSArray* tryListOwnKeys(JSGlobalObject* globalObject, Object& compiled, OwnKeysKind kind)
{
    VM& vm = globalObject->vm();
    if (JSObject* extra = kind == OwnKeysKind::Symbols ? nullptr : compiled.extraProperties(); extra && hasIndexedProperties(extra->indexingType()))
        return tryListKeysAsCreated(globalObject, compiled, extra, kind);
    KeyListKind listKind = kind == OwnKeysKind::Symbols ? KeyListKind::Symbols : kind == OwnKeysKind::All ? KeyListKind::StringsAndSymbols : KeyListKind::Strings;
    auto findKeys = [&] {
        return kind == OwnKeysKind::Keys ? compiled.enumerableKeys(vm) : compiled.keys(vm, listKind);
    };
    JSCellButterfly* keys = findKeys();
    if (!keys && kind != OwnKeysKind::Symbols && compiled.extraProperties()) {
        compiled.ensureStructureForExtraProperties(vm);
        if (compiled.hasKeyOrderOfItsOwn())
            compiled.prepareToListKeys(vm);
        keys = findKeys();
    }
    if (keys)
        return JSArray::createWithButterfly(vm, nullptr, globalObject->originalArrayStructureForIndexingType(keys->indexingMode()), keys->toButterfly());
    JSObject* extra = compiled.extraProperties();
    if (kind == OwnKeysKind::Symbols || (!extra && compiled.hasExtraProperties()))
        return nullptr;
    if (JSArray* list = extra ? compiled.tryCreateKeysArrayWithExtraProperties(globalObject) : nullptr)
        return list;
    if (kind == OwnKeysKind::Keys)
        return tryListKeysAsCreated(globalObject, compiled, extra, kind);
    bool listsSymbols = kind == OwnKeysKind::All;
    if (JSCellButterfly* kept = findKeptOwnKeys(compiled, listsSymbols))
        return JSArray::createWithButterfly(vm, nullptr, globalObject->originalArrayStructureForIndexingType(kept->indexingMode()), kept->toButterfly());
    JSArray* list = tryListKeysAsCreated(globalObject, compiled, extra, kind);
    if (list)
        didListOwnKeys(vm, compiled, listsSymbols, list);
    return list;
}

static JSArray* tryCreateValuesArray(JSGlobalObject* globalObject, unsigned count, const Invocable<JSValue(unsigned)> auto& valueAt)
{
    VM& vm = globalObject->vm();
    JSArray* values = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), count);
    if (!values)
        return nullptr;
    auto elements = values->butterfly()->contiguous();
    for (unsigned index = 0; index < count; ++index) {
        JSValue value = valueAt(index);
        if (!value)
            return nullptr;
        elements.at(values, index).set(vm, values, value);
    }
    return values;
}

static JSArray* tryListExportNames(JSGlobalObject* globalObject, ModuleNamespace* moduleNamespace)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Vector<UniquedStringImpl*, 8> names;
    MarkedArgumentBuffer values;
    bool didReadExports = moduleNamespace->tryReadExports(globalObject, names, values);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!didReadExports)
        return nullptr;
    return tryCreateValuesArray(globalObject, static_cast<unsigned>(names.size()), [&](unsigned index) -> JSValue { return jsOwnedStringKeepingImpl(vm, String(names[index])); });
}

JSC_DEFINE_JIT_OPERATION(operationAOTOwnPropertyKeys, JSCell*, (Instance* instance, EncodedJSValue encodedValue, uint32_t encodedKind))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTOwnPropertyKeys);
    JSValue value = JSValue::decode(encodedValue);
    OwnKeysKind kind = static_cast<OwnKeysKind>(encodedKind);
    JSObject* object;
    if (value.isObject()) [[likely]] {
        object = asObject(value);
        if (object->type() == ProxyObjectType) [[unlikely]] {
            JSObject* target = RuntimeHooks::proxyOwnKeysTarget(vm, object, kind == OwnKeysKind::Keys);
            OPERATION_RETURN_IF_EXCEPTION(scope, nullptr);
            if (target) {
                countEvent(vm, RuntimeCounterID::ProxyTargetsListed);
                object = target;
            }
        }
        markPristineIfOriginal(*instance, object);
    } else {
        if (kind == OwnKeysKind::All || value.isUndefinedOrNull()) {
            JSValue list = callInEngine(instance, engineFunctionFor(kind), value);
            OPERATION_RETURN_IF_EXCEPTION(scope, nullptr);
            OPERATION_RETURN(scope, list.asCell());
        }
        object = value.toObject(globalObject);
        OPERATION_RETURN_IF_EXCEPTION(scope, nullptr);
    }
    if (object->structure()->isDictionary()) [[unlikely]]
        flattenForListing(vm, object);
    Object* compiled = instance->state->objects->layouts.compiledObject(object);
    if (compiled && !globalObject->isHavingABadTime()) {
        if (JSArray* keys = tryListOwnKeys(globalObject, *compiled, kind))
            OPERATION_RETURN(scope, keys);
    }
    if (auto* moduleNamespace = kind == OwnKeysKind::Keys && !compiled && !globalObject->isHavingABadTime() ? dynamicDowncast<ModuleNamespace>(object) : nullptr; moduleNamespace && !moduleNamespace->someMockIsSeen()) {
        JSArray* names = tryListExportNames(globalObject, moduleNamespace);
        OPERATION_RETURN_IF_EXCEPTION(scope, nullptr);
        if (names)
            OPERATION_RETURN(scope, names);
    }
    switch (kind) {
    case OwnKeysKind::Keys:
        OPERATION_RETURN(scope, ownPropertyKeys(globalObject, object, PropertyNameMode::Strings, DontEnumPropertiesMode::Exclude));
    case OwnKeysKind::Names:
        OPERATION_RETURN(scope, ownPropertyKeys(globalObject, object, PropertyNameMode::Strings, DontEnumPropertiesMode::Include));
    case OwnKeysKind::Symbols:
        OPERATION_RETURN(scope, ownPropertyKeys(globalObject, object, PropertyNameMode::Symbols, DontEnumPropertiesMode::Include));
    case OwnKeysKind::All:
        OPERATION_RETURN(scope, ownPropertyKeys(globalObject, object, PropertyNameMode::StringsAndSymbols, DontEnumPropertiesMode::Include));
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static JSArray* tryCreateEntry(VM& vm, Structure* structure, JSValue key, JSValue value)
{
    ASSERT(structure->indexingType() == ArrayWithContiguous && !structure->outOfLineCapacity());
    constexpr unsigned length = 2;
    unsigned vectorLength = Butterfly::optimalContiguousVectorLength(static_cast<size_t>(0), length);
    void* memory = vm.auxiliarySpace().allocate(vm, Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)), nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    Butterfly* butterfly = Butterfly::fromBase(memory, 0, 0);
    butterfly->setVectorLength(vectorLength);
    butterfly->setPublicLength(length);
    auto elements = butterfly->contiguous();
    elements.atUnsafe(0).setWithoutWriteBarrier(key);
    elements.atUnsafe(1).setWithoutWriteBarrier(value);
    Butterfly::clearRange(ArrayWithContiguous, butterfly, length, vectorLength);
    JSArray* entry = JSArray::createWithButterfly(vm, nullptr, structure, butterfly);
    ensureStillAliveHere(key);
    ensureStillAliveHere(value);
    return entry;
}

static JSArray* tryCreateEntriesArray(JSGlobalObject* globalObject, unsigned count, const Invocable<JSValue(unsigned)> auto& keyAt, const Invocable<JSValue(unsigned)> auto& valueAt)
{
    VM& vm = globalObject->vm();
    Structure* structure = globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous);
    JSArray* entries = JSArray::tryCreate(vm, structure, count);
    if (!entries)
        return nullptr;
    auto elements = entries->butterfly()->contiguous();
    for (unsigned index = 0; index < count; ++index) {
        JSValue value = valueAt(index);
        if (!value)
            return nullptr;
        JSArray* entry = tryCreateEntry(vm, structure, keyAt(index), value);
        if (!entry)
            return nullptr;
        elements.at(entries, index).set(vm, entries, entry);
    }
    return entries;
}

static JSArray* tryCreateList(JSGlobalObject* globalObject, OwnPropertyList list, unsigned count, JSCellButterfly* keys, const Invocable<JSValue(unsigned)> auto& valueAt)
{
    if (list == OwnPropertyList::Values)
        return tryCreateValuesArray(globalObject, count, valueAt);
    if (!keys || keys->length() != count)
        return nullptr;
    auto keyAt = [&](unsigned index) { return keys->get(index); };
    JSArray* entries = list == OwnPropertyList::FlatEntries ? tryCreateFlatEntriesArray(globalObject, count, keyAt, valueAt) : tryCreateEntriesArray(globalObject, count, keyAt, valueAt);
    ensureStillAliveHere(keys);
    return entries;
}

static constexpr uint16_t flagsBarringListing = fieldIsNotEnumerable | fieldIsAccessor;

static JSArray* tryListElementsAndFields(JSGlobalObject* globalObject, const Object& compiled, JSObject* extra, OwnPropertyList list)
{
    VM& vm = globalObject->vm();
    if (extra->type() != FinalObjectType || isValidOffset(extra->structure()->maxOffset()) || extra->hasNonReifiedStaticProperties() || extra->canHaveExistingOwnIndexedGetterSetterProperties())
        return nullptr;
    if (compiled.orderWord() & orderWordHasFieldOutsideSlot || compiled.hasKeyOrderOfItsOwn())
        return nullptr;
    bool listsKeys = list != OwnPropertyList::Values;
    State& state = compiled.state();
    RuntimeLayoutTable& layouts = state.objects->layouts;
    std::span<const FieldData> fields = compiled.layout().fields();
    MarkedArgumentBuffer keys;
    MarkedArgumentBuffer values;
    if (extra->canHaveExistingOwnIndexedProperties()) {
        extra->forEachOwnElement<JSObject::SortMode::Ascending>([&](unsigned index, JSValue value) {
            if (listsKeys)
                keys.append(jsString(vm, String::number(index).releaseImpl()));
            values.append(value);
            return IterationStatus::Continue;
        });
    }
    bool isListed = true;
    compiled.forEachFieldInKeyOrder(state, [&](uint16_t index) {
        const FieldData& field = fields[index];
        if (!layouts.hasStringKey(field))
            return;
        isListed &= !(field.flags & flagsBarringListing);
        JSValue value = isListed ? compiled.read(field) : JSValue();
        if (!value)
            return;
        if (listsKeys)
            keys.append(jsOwnedStringKeepingImpl(vm, String(layouts.nameOf(vm, field))));
        values.append(value);
    });
    // Both are asked on every path: ~MarkedVector() asserts that a buffer that grew was asked whether it overflowed.
    bool keysOverflowed = keys.hasOverflowed();
    bool valuesOverflowed = values.hasOverflowed();
    if (!isListed || keysOverflowed || valuesOverflowed || values.size() >= MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH)
        return nullptr;
    unsigned count = static_cast<unsigned>(values.size());
    auto keyAt = [&](unsigned index) { return keys.at(index); };
    auto valueAt = [&](unsigned index) { return values.at(index); };
    switch (list) {
    case OwnPropertyList::Values:
        return tryCreateValuesArray(globalObject, count, valueAt);
    case OwnPropertyList::FlatEntries:
        return tryCreateFlatEntriesArray(globalObject, count, keyAt, valueAt);
    case OwnPropertyList::Entries:
        return tryCreateEntriesArray(globalObject, count, keyAt, valueAt);
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static JSArray* tryListOwnProperties(JSGlobalObject* globalObject, const Object& compiled, OwnPropertyList list)
{
    VM& vm = globalObject->vm();
    bool listsKeys = list != OwnPropertyList::Values;
    if (!compiled.hasExtraProperties()) {
        std::optional<std::span<const FieldAsProperty>> fields = compiled.fieldsInKeyOrder();
        if (!fields)
            return nullptr;
        auto valueAt = [&](unsigned index) -> JSValue {
            const FieldAsProperty& property = (*fields)[index];
            if (property.field->flags & flagsBarringListing)
                return { };
            return compiled.readListedField(property);
        };
        return tryCreateList(globalObject, list, static_cast<unsigned>(fields->size()), listsKeys ? compiled.keys(vm) : nullptr, valueAt);
    }

    if (JSObject* extra = compiled.extraProperties(); extra && hasIndexedProperties(extra->indexingType()))
        return tryListElementsAndFields(globalObject, compiled, extra, list);

    DeferGC deferGC(vm);
    const CachedPropertyList* listed = cachedPropertyList(vm, compiled);
    if (!listed)
        return nullptr;
    const Vector<PropertyListEntry>* properties = &listed->properties;
    JSCellButterfly* keys = listsKeys ? listed->keys : nullptr;
    if (listsKeys && !keys)
        keys = compiled.keysWithExtraProperties(vm);
    JSObject* extraProperties = compiled.extraProperties();
    auto valueAt = [&](unsigned index) -> JSValue {
        const PropertyListEntry& property = properties->at(index);
        if (property.field && property.field->flags & flagsBarringListing)
            return { };
        return compiled.readPropertyListEntry(property, extraProperties);
    };
    return tryCreateList(globalObject, list, static_cast<unsigned>(properties->size()), keys, valueAt);
}

static bool isListedWithoutRunningCode(JSObject* object)
{
    return !object->hasNonReifiedStaticProperties() && object->structure()->canPerformFastPropertyEnumerationCommon() && !object->canHaveExistingOwnIndexedProperties();
}

static JSArray* tryListFlatEntriesOfOrdinaryObject(JSGlobalObject* globalObject, JSObject* object)
{
    VM& vm = globalObject->vm();
    Structure* structure = object->structure();
    Vector<UniquedStringImpl*, 16> names;
    MarkedArgumentBuffer values;
    structure->forEachProperty(vm, [&](const PropertyTableEntry& entry) -> bool {
        if (!(entry.attributes() & PropertyAttribute::DontEnum) && !entry.key()->isSymbol()) {
            names.append(entry.key());
            values.appendWithCrashOnOverflow(object->getDirect(entry.offset()));
        }
        return true;
    });
    JSCellButterfly* cachedKeys = structure->cachedPropertyNames(CachedPropertyNamesKind::EnumerableStrings);
    if (cachedKeys && cachedKeys->length() != names.size())
        cachedKeys = nullptr;
    JSArray* entries = tryCreateFlatEntriesArray(globalObject, static_cast<unsigned>(names.size()), [&](unsigned index) -> JSValue {
        if (cachedKeys && asString(cachedKeys->get(index))->tryGetValueImpl() == names[index])
            return cachedKeys->get(index);
        return jsOwnedStringKeepingImpl(vm, names[index]);
    }, [&](unsigned index) {
        return values.at(index);
    });
    ensureStillAliveHere(object);
    return entries;
}

static NEVER_INLINE JSArray* tryListCallingGetters(JSGlobalObject* globalObject, Object* compiled, OwnPropertyList list)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer keys;
    MarkedArgumentBuffer values;
    bool listsKeys = list != OwnPropertyList::Values;
    bool isListed = PropertyWalk::tryListCallingGetters(globalObject, compiled, listsKeys ? &keys : nullptr, values);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!isListed)
        return nullptr;
    unsigned count = static_cast<unsigned>(values.size());
    auto keyAt = [&](unsigned index) { return keys.at(index); };
    auto valueAt = [&](unsigned index) { return values.at(index); };
    JSArray* array = nullptr;
    if (!globalObject->isHavingABadTime()) [[likely]]
        array = !listsKeys ? tryCreateValuesArray(globalObject, count, valueAt) : list == OwnPropertyList::FlatEntries ? tryCreateFlatEntriesArray(globalObject, count, keyAt, valueAt) : tryCreateEntriesArray(globalObject, count, keyAt, valueAt);
    if (array) [[likely]]
        return array;
    array = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, nullptr);
    for (unsigned index = 0; index < count; ++index) {
        if (list == OwnPropertyList::FlatEntries) {
            array->putDirectIndex(globalObject, index * 2, keyAt(index));
            RETURN_IF_EXCEPTION(scope, nullptr);
            array->putDirectIndex(globalObject, index * 2 + 1, valueAt(index));
        } else if (list == OwnPropertyList::Entries) {
            JSArray* entry = constructArrayPair(globalObject, keyAt(index), valueAt(index));
            RETURN_IF_EXCEPTION(scope, nullptr);
            array->putDirectIndex(globalObject, index, entry);
        } else
            array->putDirectIndex(globalObject, index, valueAt(index));
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return array;
}

static JSArray* tryListExports(JSGlobalObject* globalObject, ModuleNamespace* moduleNamespace, OwnPropertyList list)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Vector<UniquedStringImpl*, 8> names;
    MarkedArgumentBuffer values;
    bool didReadExports = moduleNamespace->tryReadExports(globalObject, names, values);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!didReadExports)
        return nullptr;
    unsigned count = static_cast<unsigned>(values.size());
    auto keyAt = [&](unsigned index) -> JSValue { return jsOwnedStringKeepingImpl(vm, String(names[index])); };
    auto valueAt = [&](unsigned index) { return values.at(index); };
    switch (list) {
    case OwnPropertyList::Values:
        return tryCreateValuesArray(globalObject, count, valueAt);
    case OwnPropertyList::FlatEntries:
        return tryCreateFlatEntriesArray(globalObject, count, keyAt, valueAt);
    case OwnPropertyList::Entries:
        return tryCreateEntriesArray(globalObject, count, keyAt, valueAt);
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static JSValue listOwnProperties(Instance* instance, JSValue value, OwnPropertyList list)
{
    JSGlobalObject* globalObject = instance->globalObject;
    VM& vm = *instance->vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (Object* compiled = instance->state->objects->layouts.compiledObject(value); compiled && !globalObject->isHavingABadTime()) {
        compiled->prepareToListKeys(vm);
        if (JSArray* array = tryListOwnProperties(globalObject, *compiled, list))
            return array;
        if (PropertyWalk::hasGetterToCall(compiled)) {
            JSArray* array = tryListCallingGetters(globalObject, compiled, list);
            RETURN_IF_EXCEPTION(scope, { });
            if (array)
                return array;
        }
    }
    if (auto* moduleNamespace = value.isCell() && !globalObject->isHavingABadTime() ? dynamicDowncast<ModuleNamespace>(value.asCell()) : nullptr) {
        JSArray* array = tryListExports(globalObject, moduleNamespace, list);
        RETURN_IF_EXCEPTION(scope, { });
        if (array)
            return array;
    }
    JSValue listed;
    if (value.isUndefinedOrNull() && list != OwnPropertyList::FlatEntries) {
        throwTypeError(globalObject, scope, makeString("Object."_s, list == OwnPropertyList::Values ? "values"_s : "entries"_s, " requires that input parameter not be null or undefined"_s).impl());
        return { };
    }
    if (list == OwnPropertyList::FlatEntries && (!value.isObject() || !isListedWithoutRunningCode(asObject(value))))
        listed = callInEngine(instance, Builtins::ObjectEntries, value);
    else if (JSArray* entries = list == OwnPropertyList::FlatEntries ? tryListFlatEntriesOfOrdinaryObject(globalObject, asObject(value)) : nullptr)
        return entries;
    else
        listed = list == OwnPropertyList::Values ? objectValues(vm, globalObject, value) : objectEntries(vm, globalObject, value);
    RETURN_IF_EXCEPTION(scope, { });
    if (list != OwnPropertyList::FlatEntries)
        return listed;

    JSArray* pairs = uncheckedDowncast<JSArray>(listed);
    auto memberAt = [&](unsigned index, unsigned member) {
        return uncheckedDowncast<JSArray>(pairs->getDirectIndex(globalObject, index))->getDirectIndex(globalObject, member);
    };
    if (JSArray* entries = tryCreateFlatEntriesArray(globalObject, pairs->length(), [&](unsigned index) { return memberAt(index, 0); }, [&](unsigned index) { return memberAt(index, 1); }))
        return entries;
    JSArray* entries = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });
    for (unsigned index = 0; index < pairs->length(); ++index) {
        for (unsigned member : { 0u, 1u }) {
            entries->putDirectIndex(globalObject, index * 2 + member, memberAt(index, member));
            RETURN_IF_EXCEPTION(scope, { });
        }
    }
    return entries;
}

static NEVER_INLINE OperationReturnType<EncodedJSValue> JIT_OPERATION_ATTRIBUTES objectToStringOfAnyValueSlow(Instance* instance, EncodedJSValue encodedValue)
{
    JSValue value = JSValue::decode(encodedValue);
    if (value.isCell() && value.asCell()->type() == ProxyObjectType) [[unlikely]]
        return { encodedJSValue(), nullptr };
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTObjectToStringOfAnyValue);
    JSString* text = objectPrototypeToString(globalObject, value);
    OPERATION_RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (text->isRope()) {
        text->value(globalObject);
        OPERATION_RETURN_IF_EXCEPTION(scope, encodedJSValue());
    }
    OPERATION_RETURN(scope, JSValue::encode(text));
}

JSC_DEFINE_JIT_OPERATION(operationAOTObjectToStringOfAnyValue, EncodedJSValue, (Instance* instance, EncodedJSValue encodedValue))
{
    JSValue value = JSValue::decode(encodedValue);
    const SmallStrings& texts = instance->vm->smallStrings;
    if (value.isString())
        return { JSValue::encode(texts.objectStringString()), nullptr };
    if (value.isNumber())
        return { JSValue::encode(texts.objectNumberString()), nullptr };
    if (value.isBoolean())
        return { JSValue::encode(texts.objectBooleanString()), nullptr };
    if (value.isUndefined())
        return { JSValue::encode(texts.objectUndefinedString()), nullptr };
    if (value.isNull())
        return { JSValue::encode(texts.objectNullString()), nullptr };
    if (value.isObject() && asObject(value)->type() != ProxyObjectType) {
        JSValue cached = asObject(value)->structure()->cachedSpecialProperty(CachedSpecialPropertyKey::ToStringTag);
        if (cached && !asString(cached)->isRope())
            return { JSValue::encode(cached), nullptr };
    }
    AOT_MUST_TAIL_CALL return objectToStringOfAnyValueSlow(instance, encodedValue);
}

JSC_DEFINE_JIT_OPERATION(operationAOTObjectValues, JSCell*, (Instance* instance, EncodedJSValue encodedValue))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTObjectValues);
    JSValue values = listOwnProperties(instance, JSValue::decode(encodedValue), OwnPropertyList::Values);
    OPERATION_RETURN_IF_EXCEPTION(scope, nullptr);
    OPERATION_RETURN(scope, values.asCell());
}

JSC_DEFINE_JIT_OPERATION(operationAOTObjectEntries, JSCell*, (Instance* instance, EncodedJSValue encodedValue))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTObjectEntries);
    JSValue entries = listOwnProperties(instance, JSValue::decode(encodedValue), OwnPropertyList::Entries);
    OPERATION_RETURN_IF_EXCEPTION(scope, nullptr);
    OPERATION_RETURN(scope, entries.asCell());
}

JSC_DEFINE_JIT_OPERATION(operationAOTIsPrototypeOf, size_t, (Instance* instance, EncodedJSValue encodedPrototype, EncodedJSValue encodedValue))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTIsPrototypeOf);
    JSValue value = JSValue::decode(encodedValue);
    if (!value.isObject())
        OPERATION_RETURN(scope, false);
    JSObject* prototype = JSValue::decode(encodedPrototype).toThis(globalObject, ECMAMode::strict()).toObject(globalObject);
    OPERATION_RETURN_IF_EXCEPTION(scope, false);
    for (JSValue above = asObject(value)->getPrototype(globalObject); ; above = asObject(above)->getPrototype(globalObject)) {
        OPERATION_RETURN_IF_EXCEPTION(scope, false);
        if (!above.isObject())
            OPERATION_RETURN(scope, false);
        if (above == prototype)
            OPERATION_RETURN(scope, true);
    }
}

JSC_DEFINE_JIT_OPERATION(operationAOTPropertyIsEnumerable, size_t, (Instance* instance, EncodedJSValue encodedBase, EncodedJSValue encodedKey))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTPropertyIsEnumerable);
    auto name = JSValue::decode(encodedKey).toPropertyKey(globalObject);
    OPERATION_RETURN_IF_EXCEPTION(scope, false);
    JSObject* object = JSValue::decode(encodedBase).toObject(globalObject);
    OPERATION_RETURN_IF_EXCEPTION(scope, false);
    if (Object* compiled = compiledObjectOrNull(object); compiled && hasPendingStars(*compiled)) {
        PropertySlot slot(object, PropertySlot::InternalMethodType::HasProperty);
        bool isOwn = Object::getOwnPropertySlot(object, globalObject, name, slot);
        OPERATION_RETURN_IF_EXCEPTION(scope, false);
        OPERATION_RETURN(scope, isOwn && !(slot.attributes() & PropertyAttribute::DontEnum));
    }
    PropertyDescriptor descriptor;
    bool isOwn = object->getOwnPropertyDescriptor(globalObject, name, descriptor);
    OPERATION_RETURN_IF_EXCEPTION(scope, false);
    OPERATION_RETURN(scope, isOwn && descriptor.enumerable());
}

JSC_DEFINE_JIT_OPERATION(operationAOTSetLiteralPrototype, void, (Instance* instance, JSCell* cell, EncodedJSValue encodedPrototype, uint32_t refusesOtherValues))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTSetLiteralPrototype);
    JSObject* object = cellArgument<JSObject>(cell, Entry::operationAOTSetLiteralPrototype);
    JSValue prototype = JSValue::decode(encodedPrototype);
    if (!prototype.isObject() && !prototype.isNull()) {
        if (refusesOtherValues)
            throwTypeError(globalObject, scope, "Object prototype may only be an Object or null."_s);
        OPERATION_RETURN(scope);
    }
    if (Object* compiled = instance->state->objects->layouts.compiledObject(object)) {
        if (refusesOtherValues && prototype.isObject())
            instance->state->objects->classes.willLinkCreatedObject(vm, compiled->layout(), asObject(prototype));
        if (compiled->getPrototypeDirect() != prototype)
            compiled->setPrototypeAtCreation(vm, prototype);
        OPERATION_RETURN(scope);
    }
    object->setPrototypeDirect(vm, prototype);
    OPERATION_RETURN(scope);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTReadsIteratorOfListUnseen, size_t, (Instance* instance, EncodedJSValue encodedList))
{
    JSGlobalObject* globalObject = instance->globalObject;
    Structure* structure = asObject(JSValue::decode(encodedList))->structure();
    return !structure->hasAnyKindOfGetterSetterProperties() && structure->storedPrototype() == JSValue(globalObject->arrayPrototype()) && globalObject->isArrayPrototypeIteratorProtocolFastAndNonObservable();
}

template<Entry entry, bool mayCallGetters>
static ALWAYS_INLINE OperationReturnType<size_t> assignSource(Instance* instance, CallerFrameAndPC* frameRecord, JSCell* target, EncodedJSValue encodedSource)
{
    AOT_OPERATION_BEGIN_IN_FRAME(instance, frameRecord, entry);
    JSValue source = JSValue::decode(encodedSource);
    if (!source.isCell())
        OPERATION_RETURN(scope, true);
    if (!source.isObject())
        OPERATION_RETURN(scope, false);
    if (Object* compiled = compiledObjectOrNull(source); compiled && compiled->layout().kind() == LayoutKind::Record && !compiled->hasFlagsInOrderWord() && !compiled->hasOutOfLineKeyOrder() && !countOf(compiled->orderWord()))
        OPERATION_RETURN(scope, true);
    JSObject* object = cellArgument<JSObject>(target, entry);
    JSObject* from = asObject(source);
    if (!mayCallGetters && isCompiledObject(from) && PropertyWalk::hasGetterToCall(from))
        OPERATION_RETURN(scope, false);
    if (Object* record = compiledObjectOrNull(object))
        OPERATION_RETURN(scope, (!isCompiledObject(from) && &record->state() == instance->state && tryAssignOrdinaryObjectAsBefore(vm, *instance->state, *record, from)) || PropertyWalk::tryAssign(vm, object, from));
    if (isCompiledObject(from) && tryAssignToOrdinaryObject(vm, *instance->state, object, from))
        OPERATION_RETURN(scope, true);
    JSFinalObject* ordinary = dynamicDowncast<JSFinalObject>(object);
    if (!ordinary || !from->staticPropertiesReified() || !ordinary->isStructureExtensible() || !(ordinary->canPerformFastPutInlineExcludingProto() || PropertyWalk::wouldPerformFastPut(vm, ordinary)))
        OPERATION_RETURN(scope, false);
    Vector<UniquedStringImpl*, 8> names;
    MarkedArgumentBuffer values;
    bool didAssign = objectAssignFast(globalObject, ordinary, from, names, values);
    OPERATION_RETURN_IF_EXCEPTION(scope, true);
    if (!didAssign) {
        didAssign = PropertyWalk::tryAssignCallingGetters(globalObject, ordinary, from);
        OPERATION_RETURN_IF_EXCEPTION(scope, true);
    }
    OPERATION_RETURN(scope, didAssign);
}

JSC_DEFINE_JIT_OPERATION(operationAOTObjectAssignWithoutCode, size_t, (Instance* instance, JSCell* target, EncodedJSValue encodedSource))
{
    if (tryAssignFollowingPlanWithoutFrame(*instance, target, encodedSource))
        return { true, nullptr };
    return assignSource<Entry::operationAOTObjectAssignWithoutCode, true>(instance, AOT_OPERATION_FRAME_RECORD(), target, encodedSource);
}

JSC_DEFINE_JIT_OPERATION(operationAOTObjectAssignWithoutGetters, size_t, (Instance* instance, JSCell* target, EncodedJSValue encodedSource))
{
    if (tryAssignFollowingPlanWithoutFrame(*instance, target, encodedSource))
        return { true, nullptr };
    return assignSource<Entry::operationAOTObjectAssignWithoutGetters, false>(instance, AOT_OPERATION_FRAME_RECORD(), target, encodedSource);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTObjectCreate, JSCell*, (Instance* instance, JSCell* prototypeOrNull, uint32_t isSmall))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTObjectCreate);
    DeferTerminationForAWhile deferTermination(vm);
    if (!prototypeOrNull && isSmall) {
        auto& data = instance->allocation.inlineAllocations[static_cast<unsigned>(InlineAllocation::SmallNullPrototypeObject)];
        if (!data.allocator) [[unlikely]]
            prepareFinalObjectAllocation(instance, InlineAllocation::SmallNullPrototypeObject, JSFinalObject::createStructure(vm, globalObject, jsNull(), smallObjectInlineCapacity));
        OPERATION_RETURN(scope, constructEmptyObject(vm, std::bit_cast<StructureID>(static_cast<uint32_t>(data.header)).decode()));
    }
    if (!prototypeOrNull) {
        Structure* structure = globalObject->nullPrototypeObjectStructure();
        prepareFinalObjectAllocation(instance, InlineAllocation::NullPrototypeObject, structure);
        OPERATION_RETURN(scope, constructEmptyObject(vm, structure));
    }
    JSObject* prototype = cellArgument<JSObject>(prototypeOrNull, Entry::operationAOTObjectCreate);
    prepareFinalObjectAllocation(instance, InlineAllocation::DefaultFinalObject, globalObject->objectStructureForObjectConstructor());
    JSFinalObject* object = constructEmptyObject(globalObject, prototype);
    instance->state->builtinFamilies->cacheObjectCreate(prototype, object->structure());
    OPERATION_RETURN(scope, object);
}

static ALWAYS_INLINE JSObject* tryDescribeField(JSGlobalObject* globalObject, JSObject* object, JSValue key)
{
    Object* compiled = compiledObjectOrNull(object);
    StringImpl* text = compiled && key.isString() ? asString(key)->tryGetValueImpl() : nullptr;
    if (!text || !text->isAtom())
        return nullptr;
    const FieldData* field = compiled->fieldNamed(compiled->state(), PropertyName(static_cast<UniquedStringImpl*>(text)));
    JSValue value = field && !field->isPrivate() && !field->isAccessor() ? compiled->readInline(*field) : JSValue();
    if (!value)
        return nullptr;
    VM& vm = globalObject->vm();
    unsigned attributes = compiled->attributesOf(*field);
    JSObject* result = constructEmptyObject(vm, globalObject->dataPropertyDescriptorObjectStructure());
    result->putDirectOffset(vm, dataPropertyDescriptorValuePropertyOffset, value);
    result->putDirectOffset(vm, dataPropertyDescriptorWritablePropertyOffset, jsBoolean(!(attributes & PropertyAttribute::ReadOnly)));
    result->putDirectOffset(vm, dataPropertyDescriptorEnumerablePropertyOffset, jsBoolean(!(attributes & PropertyAttribute::DontEnum)));
    result->putDirectOffset(vm, dataPropertyDescriptorConfigurablePropertyOffset, jsBoolean(!(attributes & PropertyAttribute::DontDelete)));
    countEvent(vm, RuntimeCounterID::FieldsDescribed);
    return result;
}

JSC_DEFINE_JIT_OPERATION(operationAOTGetOwnPropertyDescriptor, EncodedJSValue, (Instance* instance, EncodedJSValue encodedBase, EncodedJSValue encodedKey))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTGetOwnPropertyDescriptor);
    JSValue base = JSValue::decode(encodedBase);
    JSObject* object;
    if (base.isObject()) [[likely]]
        object = asObject(base);
    else {
        if (base.isUndefinedOrNull())
            OPERATION_RETURN(scope, JSValue::encode(callInEngine(instance, Builtins::ObjectGetOwnPropertyDescriptor, base, JSValue::decode(encodedKey))));
        object = base.toObject(globalObject);
        OPERATION_RETURN_IF_EXCEPTION(scope, encodedJSValue());
    }
    if (JSObject* described = tryDescribeField(globalObject, object, JSValue::decode(encodedKey)))
        OPERATION_RETURN(scope, JSValue::encode(described));
    auto name = JSValue::decode(encodedKey).toPropertyKey(globalObject);
    OPERATION_RETURN_IF_EXCEPTION(scope, encodedJSValue());
    OPERATION_RETURN(scope, JSValue::encode(objectConstructorGetOwnPropertyDescriptor(globalObject, object, name)));
}

struct OwnPropertyFields {
    JSValue isPresent { jsBoolean(false) };
    JSValue value { jsUndefined() };
    JSValue writable { jsUndefined() };
    JSValue getter { jsUndefined() };
    JSValue setter { jsUndefined() };
    JSValue isEnumerable { jsBoolean(false) };
    JSValue isConfigurable { jsBoolean(false) };
};

static OwnPropertyFields ownPropertyFieldsOf(const PropertyDescriptor& descriptor)
{
    auto orUndefined = [](JSValue value) {
        return value ? value : jsUndefined();
    };
    return {
        .isPresent = jsBoolean(true),
        .value = orUndefined(descriptor.value()),
        .writable = descriptor.writablePresent() ? jsBoolean(descriptor.writable()) : jsUndefined(),
        .getter = descriptor.getterPresent() ? orUndefined(descriptor.getter()) : jsUndefined(),
        .setter = descriptor.setterPresent() ? orUndefined(descriptor.setter()) : jsUndefined(),
        .isEnumerable = jsBoolean(descriptor.enumerable()),
        .isConfigurable = jsBoolean(descriptor.configurable()),
    };
}

static void storeOwnPropertyFields(EncodedJSValue* results, const OwnPropertyFields& fields)
{
    std::array values { fields.isPresent, fields.value, fields.writable, fields.getter, fields.setter, fields.isEnumerable, fields.isConfigurable };
    auto words = unsafeMakeSpan(results, values.size());
    for (size_t i = 0; i < values.size(); ++i)
        words[i] = JSValue::encode(values[i]);
}

static bool hasOrdinaryOwnProperties(JSObject* object)
{
    return object->type() == FinalObjectType || object->inherits<Object>();
}

static bool mayChangeDescriptors(VM& vm, JSObject* objectPrototype)
{
    for (const Identifier* name : { &Identifiers::valueAtom(), &Identifiers::writableAtom(), &Identifiers::getAtom(), &Identifiers::setAtom(), &Identifiers::enumerableAtom(), &Identifiers::configurableAtom() }) {
        if (isValidOffset(objectPrototype->structure()->get(vm, *name)))
            return true;
    }
    return false;
}

namespace {

struct PropertiesInSlots {
    void append(UniquedStringImpl* name, JSValue valueOrAccessor, unsigned attributesOfProperty)
    {
        names.append(name);
        attributes.append(attributesOfProperty);
        valuesOrAccessors.appendWithCrashOnOverflow(valueOrAccessor);
        arePlain &= !attributesOfProperty;
    }

    void clear()
    {
        names.shrink(0);
        attributes.shrink(0);
        valuesOrAccessors.clear();
        arePlain = true;
    }

    Vector<UniquedStringImpl*, 24> names;
    Vector<unsigned, 24> attributes;
    MarkedArgumentBuffer valuesOrAccessors;
    bool arePlain { true };
};

} // anonymous namespace

static bool tryReadByStructure(VM& vm, JSObject* source, PropertiesInSlots& properties)
{
    Structure* structure = source->structure();
    if (source->type() != FinalObjectType || hasIndexedProperties(source->indexingType()) || source->hasNonReifiedStaticProperties() || structure->mayHaveImmutableProperties())
        return false;
    bool hasSymbol = false;
    bool hasCustomProperty = false;
    auto read = [&](bool readsSymbols) {
        structure->forEachProperty(vm, [&](const PropertyTableEntry& entry) -> bool {
            PropertyName name(entry.key());
            hasSymbol |= name.isSymbol();
            hasCustomProperty |= !!(entry.attributes() & PropertyAttribute::CustomAccessorOrValue);
            if (name.isSymbol() == readsSymbols && !name.isPrivateName())
                properties.append(entry.key(), source->getDirect(entry.offset()), entry.attributes());
            return true;
        });
    };
    read(false);
    if (hasSymbol)
        read(true);
    if (hasCustomProperty)
        properties.clear();
    return !hasCustomProperty;
}

static bool tryReadBySlots(VM& vm, JSObject* source, PropertiesInSlots& properties)
{
    if (!compiledObjectOrNull(source))
        return tryReadByStructure(vm, source, properties);
    return PropertyWalk::tryReadOwnDescriptors(vm, source, [&](const PropertyWalk::OwnProperty& property) {
        properties.append(property.name, property.value, property.attributes);
    });
}

static void askAgainWhatWasReadBySlots(JSGlobalObject* globalObject, JSObject* source, const PropertiesInSlots& properties)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Instance& instance = uncheckedDowncast<Object>(source)->state().instance;
    constexpr ASCIILiteral reader = "the slot reader"_s;
    for (size_t index = 0; index < properties.names.size(); ++index) {
        UniquedStringImpl* name = properties.names[index];
        if (name->isSymbol()) {
            prepareForLookup(globalObject, source, name);
            RETURN_IF_EXCEPTION(scope, void());
        }
        bool isAccessor = properties.attributes[index] & (PropertyAttribute::Accessor | PropertyAttribute::CustomAccessorOrValue);
        stopAtStaleAnswer(instance, source, name, isAccessor ? KindOfAnswer::Accessor : KindOfAnswer::Value, isAccessor ? JSValue() : properties.valuesOrAccessors.at(index), reader);
    }
    PropertyNameArrayBuilder names(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    source->methodTable()->getOwnPropertyNames(source, globalObject, names, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, void());
    for (auto& name : names) {
        if (!properties.names.contains(name.impl()))
            stopAtStaleAnswer(instance, source, name.impl(), KindOfAnswer::Absent, { }, reader);
    }
}

static bool tryDefineFieldsWithAttributes(VM& vm, JSGlobalObject* globalObject, Object& target, const PropertiesInSlots& properties)
{
    MarkedArgumentBuffer defined;
    Vector<unsigned, 24> attributes;
    for (size_t index = 0; index < properties.names.size(); ++index) {
        JSValue valueOrAccessor = properties.valuesOrAccessors.at(index);
        unsigned attributesOfProperty = properties.attributes[index];
        if (attributesOfProperty & PropertyAttribute::CustomAccessorOrValue)
            return false;
        if (attributesOfProperty & PropertyAttribute::Accessor) {
            auto* held = uncheckedDowncast<GetterSetter>(valueOrAccessor.asCell());
            valueOrAccessor = GetterSetter::create(vm, globalObject, held->isGetterNull() ? nullptr : held->getter(), held->isSetterNull() ? nullptr : held->setter());
            attributesOfProperty &= ~PropertyAttribute::ReadOnly;
        }
        defined.appendWithCrashOnOverflow(valueOrAccessor);
        attributes.append(attributesOfProperty);
    }
    return target.tryDefineFields(vm, properties.names.span(), { defined.data(), defined.size() }, attributes.span());
}

namespace {

class PropertyDefiner {
public:
    PropertyDefiner(VM& vm, JSGlobalObject* globalObject, JSObject* target)
        : m_vm(vm)
        , m_globalObject(globalObject)
        , m_target(target)
        , m_compiledTarget(compiledObjectOrNull(target))
    {
        if (m_compiledTarget && m_compiledTarget->orderWord() & orderWordIntegrityBits)
            m_compiledTarget = nullptr;
    }

    Object* compiledTargetThatRefusesNothing() const { return m_compiledTarget; }

    void define(PropertyName name, const PropertyDescriptor& descriptor)
    {
        if (m_compiledTarget && tryDefineWithoutValidation(name, descriptor))
            return;
        addNewNames();
        m_target->methodTable()->defineOwnProperty(m_target, m_globalObject, name, descriptor, true);
    }

    void addNewNames()
    {
        if (m_newNames.isEmpty())
            return;
        JSObject* extra = m_compiledTarget->ensureExtraProperties(m_vm);
        RELEASE_ASSERT(extra);
        for (UniquedStringImpl* name : m_newNames)
            m_compiledTarget->willAddExtraProperty(m_vm, name);
        extra->putOwnDataPropertyBatching(m_vm, m_newNames.mutableSpan().data(), m_newValues.data(), m_newNames.size());
        m_compiledTarget->didChangeExtraProperties(m_vm);
        didChangeOwnProperties(m_vm, *m_compiledTarget, VM::StructureChainIntegrityEvent::Add, nullptr);
        m_newNames.shrink(0);
        m_newValues.clear();
    }

private:
    bool tryDefineWithoutValidation(PropertyName name, const PropertyDescriptor& descriptor)
    {
        if (isPreparedBeforeLookups(m_vm, name.uid()))
            return false;
        Object& target = *m_compiledTarget;
        unsigned attributes = descriptor.attributes();
        const FieldData* field = target.fieldNamed(target.state(), name);
        if (field) {
            if (name.isSymbol())
                return false;
            if (FieldProperty current = findFieldProperty(m_vm, target, *field))
                return !attributes && descriptor.isDataDescriptor() && !current.attributes && current.isInSlot && target.tryStore(m_vm, *field, descriptor.value());
        } else {
            JSObject* extra = target.extraProperties();
            if (parseIndex(name) || name.isPrivateName() || (extra && isValidOffset(extra->structure()->get(m_vm, name))))
                return false;
            if (!attributes && descriptor.isDataDescriptor()) {
                m_newNames.append(name.uid());
                m_newValues.appendWithCrashOnOverflow(descriptor.value());
                return true;
            }
        }
        addNewNames();
        if (!descriptor.isAccessorDescriptor())
            return target.tryDefineAbsentProperty(m_vm, field, name, descriptor.value(), attributes & ~PropertyAttribute::Accessor);
        auto* accessor = GetterSetter::create(m_vm, m_globalObject, descriptor.getterObject(), descriptor.setterObject());
        return target.tryDefineAbsentProperty(m_vm, field, name, accessor, (attributes & ~PropertyAttribute::ReadOnly) | PropertyAttribute::Accessor);
    }

    VM& m_vm;
    JSGlobalObject* m_globalObject;
    JSObject* m_target;
    Object* m_compiledTarget;
    Vector<UniquedStringImpl*, 16> m_newNames;
    MarkedArgumentBuffer m_newValues;
};

} // anonymous namespace

} } // namespace JSC::AOT

extern "C" JS_EXPORT_PRIVATE JSC::EncodedJSValue SYSV_ABI AOT__ownEntriesFlat(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue encodedObject)
{
    return JSC::JSValue::encode(JSC::AOT::listOwnProperties(JSC::AOT::Instance::of(globalObject), JSC::JSValue::decode(encodedObject), JSC::AOT::OwnPropertyList::FlatEntries));
}

extern "C" JS_EXPORT_PRIVATE JSC::EncodedJSValue SYSV_ABI AOT__describeUnlessOrdinary(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue encodedSource)
{
    using namespace JSC;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* source = JSValue::decode(encodedSource).toObject(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (AOT::hasOrdinaryOwnProperties(source)) [[likely]]
        return JSValue::encode(source);
    JSValue descriptors = objectConstructorGetOwnPropertyDescriptors(globalObject, source);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(InternalFieldTuple::create(vm, globalObject->internalFieldTupleStructure(), descriptors, jsUndefined()));
}

extern "C" JS_EXPORT_PRIVATE JSC::EncodedJSValue SYSV_ABI AOT__definePropertiesFrom(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue encodedTarget, JSC::EncodedJSValue encodedDescribed, JSC::EncodedJSValue)
{
    using namespace JSC;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!JSValue::decode(encodedTarget).isObject()) {
        throwTypeError(globalObject, scope, DefinePropertyOnNonObjectError);
        return { };
    }
    JSObject* target = asObject(JSValue::decode(encodedTarget));
    JSObject* source = asObject(JSValue::decode(encodedDescribed));
    AOT::prepareForWalk(globalObject, source);
    RETURN_IF_EXCEPTION(scope, { });

    auto* describedElsewhere = dynamicDowncast<InternalFieldTuple>(source);
    if (describedElsewhere || !AOT::hasOrdinaryOwnProperties(target) || AOT::mayChangeDescriptors(vm, globalObject->objectPrototype())) [[unlikely]] {
        JSValue descriptors = describedElsewhere ? describedElsewhere->getInternalField(0) : objectConstructorGetOwnPropertyDescriptors(globalObject, source);
        RETURN_IF_EXCEPTION(scope, { });
        RELEASE_AND_RETURN(scope, JSValue::encode(objectDefineProperties(globalObject, target, asObject(descriptors))));
    }

    EnsureStillAliveScope sourceScope(source);
    AOT::PropertyDefiner definer(vm, globalObject, target);

    AOT::PropertiesInSlots properties;
    if (AOT::tryReadBySlots(vm, source, properties)) {
        if (vm.aotState().verifiesFastPathAnswers && AOT::compiledObjectOrNull(source)) [[unlikely]] {
            AOT::askAgainWhatWasReadBySlots(globalObject, source, properties);
            RETURN_IF_EXCEPTION(scope, { });
        }
        bool canAdd = takesEveryNewProperty(target) && std::ranges::none_of(properties.names, [&](UniquedStringImpl* name) {
            return parseIndex(*name) || AOT::isPreparedBeforeLookups(vm, name);
        }) && std::ranges::none_of(properties.attributes, [](unsigned attributes) {
            return !!(attributes & PropertyAttribute::CustomAccessorOrValue);
        });
        if (canAdd && properties.arePlain) {
            target->putOwnDataPropertyBatching(vm, properties.names.mutableSpan().data(), properties.valuesOrAccessors.data(), properties.names.size());
            return JSValue::encode(target);
        }
        if (canAdd) {
            for (size_t index = 0; index < properties.names.size(); ++index) {
                PropertyDescriptor descriptor;
                descriptor.setDescriptor(properties.valuesOrAccessors.at(index), properties.attributes[index]);
                addNewProperty(globalObject, target, properties.names[index], descriptor);
            }
            return JSValue::encode(target);
        }
        AOT::Object* compiledTarget = definer.compiledTargetThatRefusesNothing();
        if (compiledTarget && properties.arePlain && !compiledTarget->hasFlagsInOrderWord() && compiledTarget->tryDefineFields(vm, properties.names.span(), { properties.valuesOrAccessors.data(), properties.valuesOrAccessors.size() }))
            return JSValue::encode(target);
        if (compiledTarget && !properties.arePlain && !compiledTarget->hasFlagsInOrderWord() && AOT::tryDefineFieldsWithAttributes(vm, globalObject, *compiledTarget, properties))
            return JSValue::encode(target);
        for (size_t index = 0; index < properties.names.size(); ++index) {
            PropertyDescriptor descriptor;
            descriptor.setDescriptor(properties.valuesOrAccessors.at(index), properties.attributes[index]);
            definer.define(properties.names[index], descriptor);
            RETURN_IF_EXCEPTION(scope, { });
        }
        definer.addNewNames();
        return JSValue::encode(target);
    }

    PropertyNameArrayBuilder names(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    source->methodTable()->getOwnPropertyNames(source, globalObject, names, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, { });
    for (auto& name : names) {
        PropertyDescriptor descriptor;
        bool isOwn = source->getOwnPropertyDescriptor(globalObject, name, descriptor);
        RETURN_IF_EXCEPTION(scope, { });
        if (!isOwn)
            continue;
        definer.define(name, descriptor);
        RETURN_IF_EXCEPTION(scope, { });
    }
    definer.addNewNames();
    return JSValue::encode(target);
}

#endif // ENABLE(AOT)
