#include "root.h"

#include "BunClientData.h"
#include "CanStayInClone.h"
#include "MarkedList.h"
#include "ObjectBindings.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/AOTHost.h>
#include <JavaScriptCore/ButterflyInlines.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSONCacheInlines.h>
#include <JavaScriptCore/ObjectConstructorInlines.h>

namespace Bun {

using namespace JSC;

static bool hasElements(JSObject* object) { return hasIndexedProperties(object->indexingType()) && object->canHaveExistingOwnIndexedProperties(); }
static bool isEnumerableString(const PropertyTableEntry& entry) { return !(entry.attributes() & PropertyAttribute::DontEnum) && !entry.key()->isSymbol(); }
static size_t slotCount(Structure* structure) { return numberOfSlotsForMaxOffset(structure->maxOffset(), structure->inlineCapacity()); }

extern "C" uint32_t JSC__JSFinalObject__structureID(JSFinalObject* object) { return object->structureID().bits(); }
extern "C" Structure* JSC__JSFinalObject__structure(JSFinalObject* object) { return object->structure(); }
extern "C" size_t JSC__JSFinalObject__slotCount(JSFinalObject* object) { return slotCount(object->structure()); }
extern "C" uint32_t JSC__JSFinalObject__inlineSize(JSFinalObject* object) { return object->structure()->inlineSize(); }
extern "C" uint32_t JSC__JSFinalObject__outOfLineSize(JSFinalObject* object) { return object->structure()->outOfLineSize(); }
extern "C" size_t JSC__Structure__slotCount(Structure* structure) { return slotCount(structure); }
extern "C" size_t JSC__Structure__inlineCapacity(Structure* structure) { return structure->inlineCapacity(); }

enum class Listing : uint8_t {
    None,
    OfStructure,
    OfObject,
};

static Listing listingOf(JSFinalObject* object)
{
    Structure* structure = object->structure();
    if (structure->typeInfo().overridesGetOwnPropertySlot() || structure->typeInfo().overridesAnyFormOfGetOwnPropertyNames() || structure->hasNonReifiedStaticProperties())
        return Listing::None;
    return structure->isDictionary() ? Listing::OfObject : Listing::OfStructure;
}

// The caller reads the names and then the slots, and another thread could change the object in between.
extern "C" Listing JSC__JSFinalObject__listing(JSFinalObject* object) { return threadsEnabled() ? Listing::None : listingOf(object); }

extern "C" bool JSC__JSFinalObject__hasOnlyEnumerableSlots(JSFinalObject* object)
{
    Structure* structure = object->structure();
    return structure->canPerformFastPropertyEnumeration() && structure->isQuickPropertyAccessAllowedForEnumeration() && !structure->hasNonReifiedStaticProperties();
}

struct OwnProperty {
    const StringImpl* name;
    PropertyOffset slot;
};

extern "C" size_t JSC__JSFinalObject__copyEnumerableSlots(JSFinalObject* object, JSGlobalObject* globalObject, OwnProperty* properties)
{
    size_t count = 0;
    object->structure()->forEachProperty(globalObject->vm(), [&](const PropertyTableEntry& entry) {
        if (isEnumerableString(entry))
            properties[count++] = { entry.key(), entry.offset() };
        return true;
    });
    return count;
}

// Negative if they cannot be listed this way.
extern "C" ptrdiff_t JSC__CompiledObject__copyEnumerableFields(JSObject* object, JSGlobalObject* globalObject, OwnProperty* properties, size_t capacity, MarkedList& values, bool refusesOthers)
{
#if ENABLE(AOT)
    size_t count = 0;
    auto result = AOT::PropertyWalk::forEachOwnProperty(globalObject->vm(), object, refusesOthers ? AOT::PropertyWalk::Filter::StringsAndSymbols : AOT::PropertyWalk::Filter::EnumerableStrings, [&](const AOT::PropertyWalk::OwnProperty& property) {
        if ((property.attributes & PropertyAttribute::DontEnum) || property.name->isSymbol())
            return IterationStatus::Done;
        if (count < capacity) {
            properties[count] = { property.name, static_cast<PropertyOffset>(values.size()) };
            values.push(property.value);
        }
        ++count;
        return IterationStatus::Continue;
    });
    if (result == AOT::PropertyWalk::Result::Completed)
        return count;
#endif
    return -1;
}

// Negative if it may have other properties.
extern "C" ptrdiff_t JSC__CompiledObject__stringFields(JSObject* object, void* fields, size_t capacity)
{
#if ENABLE(AOT)
    auto room = unsafeMakeSpan(static_cast<AOT::PropertyWalk::StringField*>(fields), capacity);
    if (std::optional<size_t> count = AOT::PropertyWalk::tryListStringFields(object, room))
        return *count;
#endif
    return -1;
}

extern "C" EncodedJSValue JSC__JSFinalObject__slot(JSFinalObject* object, PropertyOffset offset)
{
    return object->structure()->isValidOffset(offset) ? JSValue::encode(object->getDirect(offset)) : EncodedJSValue {};
}

extern "C" void JSC__JSFinalObject__setSlot(JSFinalObject* object, JSGlobalObject* globalObject, PropertyOffset offset, EncodedJSValue value)
{
    RELEASE_ASSERT(object->structure()->isValidOffset(offset));
    object->putDirectOffset(globalObject->vm(), offset, JSValue::decode(value));
}

static_assert(firstOutOfLineOffset == 64);

extern "C" EncodedJSValue JSC__JSFinalObject__inlineSlot(JSFinalObject* object, uint32_t index) { return JSValue::encode(object->inlineStorage()[index].get()); }
extern "C" void JSC__JSFinalObject__setInlineSlot(JSFinalObject* object, JSGlobalObject* globalObject, uint32_t index, EncodedJSValue value) { object->inlineStorage()[index].set(globalObject->vm(), object, JSValue::decode(value)); }

static Structure* emptyStructure(JSGlobalObject* globalObject, size_t propertyCount)
{
    // As for an object literal: all of the room in the cell is used, and cells grow in steps of two properties.
    unsigned capacity = std::min<size_t>(roundUpToMultipleOf<2>(propertyCount), JSFinalObject::maxInlineCapacity);
    if (!capacity || capacity == JSFinalObject::defaultInlineCapacity)
        return globalObject->objectStructureForObjectConstructor();
    size_t cellSize = MarkedSpace::optimalSizeFor(JSFinalObject::allocationSize(capacity));
    capacity = std::min<size_t>((cellSize - JSFinalObject::allocationSize(0)) / sizeof(EncodedJSValue), JSFinalObject::maxInlineCapacity);
    return globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), capacity);
}

static bool makesDictionary(size_t propertyCount) { return propertyCount > Structure::s_maxTransitionLength + 1; }

extern "C" EncodedJSValue JSC__JSFinalObject__createWithRoomFor(JSGlobalObject* globalObject, size_t propertyCount)
{
    VM& vm = globalObject->vm();
    if (!propertyCount)
        return JSValue::encode(constructEmptyObject(globalObject));
    JSObject* object = JSFinalObject::create(vm, emptyStructure(globalObject, propertyCount));
    if (makesDictionary(propertyCount))
        object->convertToDictionary(vm);
    return JSValue::encode(object);
}

extern "C" JSFinalObject* JSC__JSFinalObject__createWithoutPrototype(JSGlobalObject* globalObject)
{
    return constructEmptyObject(globalObject->vm(), globalObject->nullPrototypeObjectStructure());
}

extern "C" JSFinalObject* JSC__JSFinalObject__createWithPrototype(JSGlobalObject* globalObject, JSObject* prototype)
{
    return constructEmptyObject(globalObject, prototype);
}

extern "C" bool JSC__JSFinalObject__deleteProperty(JSFinalObject* object, JSGlobalObject* globalObject, const EncodedSlice& name)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSCell::deleteProperty(object, globalObject, toIdentifier(globalObject->vm(), name, NameIs::Rare));
    return !scope.exception();
}

extern "C" Structure* JSC__Structure__createWithPermanentProperties(JSGlobalObject* globalObject, JSObject* prototype, const FfiSlice<UniquedStringImpl*>& names)
{
    VM& vm = globalObject->vm();
    RELEASE_ASSERT(names.len <= JSFinalObject::maxInlineCapacity);
    Structure* structure = JSFinalObject::createStructure(vm, globalObject, prototype, names.len);
    for (PropertyName name : names.span()) {
        RELEASE_ASSERT(!parseIndex(name) && !isValidOffset(structure->get(vm, name)));
        PropertyOffset offset;
        structure = Structure::addPropertyTransition(vm, structure, name, PropertyAttribute::DontDelete | 0, offset);
    }
    return structure;
}

extern "C" EncodedJSValue JSC__Structure__emptyWithRoomFor(JSGlobalObject* globalObject, size_t propertyCount)
{
    return makesDictionary(propertyCount) ? EncodedJSValue {} : JSValue::encode(emptyStructure(globalObject, propertyCount));
}

extern "C" EncodedJSValue JSC__Structure__forRequestHeaders(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& names)
{
    auto& known = WebCore::clientData(globalObject->vm())->requestHeadersStructures();
    if (known.ofObjectPrototype != globalObject->objectPrototype()->structure())
        return {};
    for (auto& entry : known.entries) {
        if (entry.structure && equalSpans(entry.names.span(), names.span()))
            return JSValue::encode(entry.structure);
    }
    return {};
}

extern "C" void JSC__Structure__rememberForRequestHeaders(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& names, JSFinalObject* object)
{
    Structure* structureOfObject = object->structure();
    Structure* structureOfPrototype = globalObject->objectPrototype()->structure();
    // A dictionary gets and loses properties without another structure.
    if (structureOfObject->isDictionary() || structureOfPrototype->isDictionary())
        return;
    auto& known = WebCore::clientData(globalObject->vm())->requestHeadersStructures();
    if (known.ofObjectPrototype != structureOfPrototype) {
        for (auto& entry : known.entries)
            entry.structure = nullptr;
        known.ofObjectPrototype = structureOfPrototype;
        // Another thread may have added one of the names since the caller looked for it.
        if (threadsEnabled()) [[unlikely]]
            return;
    }
    known.entries[known.next++ % known.entries.size()] = { Vector<uint8_t>(names.span()), structureOfObject };
}

template<typename CharacterType>
static NEVER_INLINE Structure* findAmongTransitions(VM& vm, Structure* shape, std::span<const CharacterType> name)
{
    if (Structure* next = vm.jsonCache().getTransition(shape, name))
        return next;
    if (shape->isDictionary())
        return nullptr;
    PropertyOffset offset;
    AtomStringImpl* cached = vm.jsonCache().existingIdentifier(vm, name);
    RefPtr found = cached ? nullptr : AtomStringImpl::lookUp(name);
    if (!cached && !found)
        return nullptr;
    Structure* next = Structure::addPropertyTransitionToExistingStructure(shape, cached ? cached : found.get(), 0, offset);
    if (next && (!vm.mayHaveUncacheableTransitions() || next->isCacheableTransitionFrom(shape)))
        vm.jsonCache().addTransition(shape, next, name);
    return next;
}

// As JSON.parse finds it.
template<typename CharacterType>
static EncodedJSValue existingTransition(VM& vm, Structure* shape, std::span<const CharacterType> name)
{
    Structure* next = shape->trySingleTransition();
    if (!next)
        next = findAmongTransitions(vm, shape, name);
    else if (next->transitionKind() != TransitionKind::PropertyAddition || next->transitionPropertyAttributes() || !WTF::equal(next->transitionPropertyName(), name) || next->transitionPropertyName()->isSymbol())
        return {};
    if (!next || (vm.mayHaveUncacheableTransitions() && !next->isCacheableTransitionFrom(shape)))
        return {};
    PropertyOffset nextOffset = shape->maxOffset() + 1;
    return next->transitionOffset() == (nextOffset == static_cast<PropertyOffset>(shape->inlineCapacity()) ? firstOutOfLineOffset : nextOffset) ? JSValue::encode(next) : EncodedJSValue {};
}

extern "C" EncodedJSValue JSC__Structure__existingTransitionLatin1(Structure* shape, JSGlobalObject* globalObject, const FfiSlice<uint8_t>& name) { return existingTransition(globalObject->vm(), shape, byteCast<Latin1Character>(name.span())); }
extern "C" EncodedJSValue JSC__Structure__existingTransitionUTF16(Structure* shape, JSGlobalObject* globalObject, const FfiSlice<char16_t>& name) { return existingTransition(globalObject->vm(), shape, name.span()); }

extern "C" EncodedJSValue JSC__JSFinalObject__shape(JSFinalObject* object)
{
    Structure* structure = object->structure();
    return checkStructureForClone(structure) && !structure->hasAnyKindOfGetterSetterProperties() ? JSValue::encode(structure) : EncodedJSValue {};
}

template<typename ValueAt>
static Butterfly* createOutOfLineStorage(VM& vm, Structure* shape, const ValueAt& valueAt)
{
    Butterfly* butterfly = Butterfly::create(vm, nullptr, 0, shape->outOfLineCapacity(), false, IndexingHeader(), 0);
    for (size_t i = 0, first = shape->inlineCapacity(), count = shape->outOfLineSize(); i < count; ++i)
        butterfly->propertyStorage()[offsetInOutOfLineStorage(firstOutOfLineOffset + i)].setWithoutWriteBarrier(valueAt(first + i));
    return butterfly;
}

static Structure* structureForNewObject(VM& vm, Structure* shape) { return shape->isDictionary() ? Structure::toCacheableDictionaryTransition(vm, shape) : shape; }

static NEVER_INLINE JSFinalObject* createObjectWithButterfly(VM& vm, Structure* shape, std::span<const EncodedJSValue> values)
{
    RELEASE_ASSERT(values.size() == slotCount(shape) && values.size() > shape->inlineCapacity());
    Butterfly* butterfly = createOutOfLineStorage(vm, shape, [&](size_t i) { return JSValue::decode(values[i]); });
    return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, butterfly, std::bit_cast<const WriteBarrierBase<Unknown>*>(values.data()));
}

// The first `count` are values. Empty ones follow, up to the inline capacity.
extern "C" EncodedJSValue JSC__JSFinalObject__createWithValues(JSGlobalObject* globalObject, Structure* shape, const FfiSlice<EncodedJSValue>& values, size_t count)
{
    VM& vm = globalObject->vm();
    if (values.len == shape->inlineCapacity() && static_cast<size_t>(shape->maxOffset() + 1) == count) [[likely]]
        return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, nullptr, std::bit_cast<const WriteBarrierBase<Unknown>*>(values.ptr)));
    return JSValue::encode(createObjectWithButterfly(vm, structureForNewObject(vm, shape), values.span()));
}

static const WriteBarrierBase<Unknown>* undefinedThenEmpty(size_t count)
{
    static constexpr auto values = [] {
        std::array<EncodedJSValue, 2 * firstOutOfLineOffset> values {};
        std::fill_n(values.begin(), firstOutOfLineOffset, JSValue::ValueUndefined);
        return values;
    }();
    return std::bit_cast<const WriteBarrierBase<Unknown>*>(values.data() + firstOutOfLineOffset - count);
}

static NEVER_INLINE JSFinalObject* createBlankObjectWithButterfly(VM& vm, Structure* shape)
{
    Butterfly* butterfly = createOutOfLineStorage(vm, shape, [](size_t) { return jsUndefined(); });
    return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, butterfly, undefinedThenEmpty(shape->inlineCapacity()));
}

extern "C" EncodedJSValue JSC__JSFinalObject__createBlank(JSGlobalObject* globalObject, Structure* shape)
{
    PropertyOffset maxOffset = shape->maxOffset();
    if (isInlineOffset(maxOffset)) [[likely]]
        return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(globalObject->vm(), shape, nullptr, undefinedThenEmpty(maxOffset + 1)));
    return JSValue::encode(createBlankObjectWithButterfly(globalObject->vm(), structureForNewObject(globalObject->vm(), shape)));
}

// The names differ, none is that of an element, and something keeps them alive.
static Structure* createDictionary(JSGlobalObject* globalObject, std::span<UniquedStringImpl* const> names)
{
    RELEASE_ASSERT(makesDictionary(names.size()));
    return Structure::createForOneObject(globalObject->vm(), emptyStructure(globalObject, names.size()), names);
}

extern "C" bool JSC__Structure__makesDictionary(size_t propertyCount) { return makesDictionary(propertyCount); }
extern "C" Structure* JSC__Structure__createDictionary(JSGlobalObject* globalObject, const FfiSlice<UniquedStringImpl*>& names) { return createDictionary(globalObject, names.span()); }

extern "C" EncodedJSValue JSC__JSFinalObject__createDictionary(JSGlobalObject* globalObject, const FfiSlice<UniquedStringImpl*>& names, const FfiSlice<EncodedJSValue>& values)
{
    return JSValue::encode(createObjectWithButterfly(globalObject->vm(), createDictionary(globalObject, names.span()), values.span()));
}

extern "C" UniquedStringImpl* JSC__Identifier__createUnlessIndex(JSGlobalObject* globalObject, const EncodedSlice& name)
{
    Identifier identifier = toIdentifier(globalObject->vm(), name, NameIs::Rare);
    return parseIndex(identifier) ? nullptr : identifier.releaseImpl().leakRef();
}

static ALWAYS_INLINE EncodedJSValue shapeForCopy(JSFinalObject* source, JSGlobalObject* globalObject)
{
    SharedCellLocker locker { source };
    Structure* structure = source->structure();
    if (!structure->canPerformFastPropertyEnumerationCommon() || structure->realm() != globalObject || !checkStructureForClone(structure) || structure->mayHaveImmutableProperties() || structure->storedPrototype() != globalObject->objectPrototype())
        return {};
    // Compiled code gets its clones with the properties inline.
    if (structure->outOfLineSize() && globalObject->vm().hasCompiledCode())
        return {};
    return structure->didTransition() || structure == globalObject->objectStructureForObjectConstructor() ? JSValue::encode(structure) : EncodedJSValue {};
}

extern "C" EncodedJSValue JSC__JSFinalObject__shapeForCopy(JSFinalObject* source, JSGlobalObject* globalObject)
{
    return JSC_CALL_WITH_COPY_FOR_THREADS(shapeForCopy, source, globalObject);
}

static NEVER_INLINE JSFinalObject* copyObjectWithButterfly(VM& vm, JSFinalObject* source, Structure* shape)
{
    Butterfly* butterfly = createOutOfLineStorage(vm, shape, [&](size_t i) { return source->getDirect(offsetForPropertyNumber(i, shape->inlineCapacity())); });
    return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, butterfly, source->inlineStorageUnsafe());
}

static ALWAYS_INLINE EncodedJSValue tryCopyFinalObject(JSFinalObject* source, JSGlobalObject* globalObject, Structure* shape)
{
    SharedCellLocker locker { source };
    if (source->structure() != shape)
        return {};
    if (isInlineOffset(shape->maxOffset())) [[likely]]
        return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(globalObject->vm(), shape, nullptr, source->inlineStorageUnsafe()));
    return JSValue::encode(copyObjectWithButterfly(globalObject->vm(), source, shape));
}

extern "C" EncodedJSValue JSC__JSFinalObject__tryCopy(JSFinalObject* source, JSGlobalObject* globalObject, Structure* shape)
{
    return JSC_CALL_WITH_COPY_FOR_THREADS(tryCopyFinalObject, source, globalObject, shape);
}

extern "C" EncodedJSValue JSC__JSObject__tryCopyEnumerableProperties(JSObject* source, JSGlobalObject* globalObject)
{
    SharedCellLocker locker { source };
    VM& vm = globalObject->vm();
    Vector<UniquedStringImpl*, 16> names;
    MarkedArgumentBufferWithSize<16> values;
    auto add = [&](UniquedStringImpl* name, JSValue value) {
        names.append(name);
        values.appendWithCrashOnOverflow(value);
    };
    Structure* structure = source->structure();
    if (source->type() == FinalObjectType) {
        if (listingOf(uncheckedDowncast<JSFinalObject>(source)) == Listing::None || structure->hasAnyKindOfGetterSetterProperties() || hasElements(source))
            return {};
        structure->forEachProperty(vm, [&](const PropertyTableEntry& entry) {
            if (isEnumerableString(entry))
                add(entry.key(), source->getDirect(entry.offset()));
            return true;
        });
    } else {
#if ENABLE(AOT)
        auto result = AOT::PropertyWalk::forEachOwnProperty(vm, source, AOT::PropertyWalk::Filter::EnumerableStrings, [&](const AOT::PropertyWalk::OwnProperty& property) {
            add(property.name, property.value);
            return property.value.isGetterSetter() || property.value.isCustomGetterSetter() || parseIndex(*property.name) ? IterationStatus::Done : IterationStatus::Continue;
        });
        if (result != AOT::PropertyWalk::Result::Completed)
#endif
            return {};
    }
    if (makesDictionary(names.size())) {
        JSObject* copy = createObjectWithButterfly(vm, createDictionary(globalObject, names.span()), { values.data(), values.size() });
        ensureStillAliveHere(source);
        return JSValue::encode(copy);
    }
    JSObject* copy = asObject(JSValue::decode(JSC__JSFinalObject__createWithRoomFor(globalObject, names.size())));
    copy->putOwnDataPropertyBatching(vm, names.mutableSpan().data(), values.data(), names.size());
    ensureStillAliveHere(source);
    return JSValue::encode(copy);
}

extern "C" EncodedJSValue JSC__CompiledObject__tryCopy(JSObject* source, JSGlobalObject* globalObject, bool onlyIfFlat)
{
#if ENABLE(AOT)
    VM& vm = globalObject->vm();
    std::array<EncodedJSValue, JSFinalObject::maxInlineCapacity> values;
    size_t count;
    uint64_t keyListID = AOT::PropertyWalk::tryReadOwnValues(source, values, count);
    if (!keyListID)
        return {};
    const auto& cached = WebCore::clientData(vm)->cloneStructureFor(keyListID);
    Structure* structure = cached.structure;
    if (!structure || cached.keyListID != keyListID || structure->realm() != globalObject || slotCount(structure) != count)
        return {};
    if (onlyIfFlat && !std::ranges::all_of(std::span { values }.first(count), [](EncodedJSValue value) { return canStayInClone(JSValue::decode(value)); }))
        return {};
    std::fill(values.begin() + count, values.begin() + structure->inlineCapacity(), EncodedJSValue {});
    JSObject* copy = JSFinalObject::createWithButterflyCopyingInlineStorage(vm, structure, nullptr, std::bit_cast<const WriteBarrierBase<Unknown>*>(values.data()));
    ensureStillAliveHere(source);
    return JSValue::encode(copy);
#else
    return {};
#endif
}

extern "C" void JSC__CompiledObject__rememberStructureOfCopy(JSObject* source, JSGlobalObject* globalObject, JSFinalObject* copy)
{
#if ENABLE(AOT)
    Structure* structure = copy->structure();
    if (!checkStructureForClone(structure) || structure->hasAnyKindOfGetterSetterProperties() || structure->isDictionary() || slotCount(structure) > structure->inlineCapacity())
        return;
    if (uint64_t keyListID = AOT::PropertyWalk::ownKeyListID(source))
        WebCore::clientData(globalObject->vm())->cloneStructureFor(keyListID) = { keyListID, structure };
#endif
}

// Whether slot n has property n, for every slot.
static bool hasSlotsInOrder(JSFinalObject* object)
{
    Structure* structure = object->structure();
    return structure->canAccessPropertiesQuicklyForEnumeration() && !structure->isDictionary() && !hasElements(object);
}

extern "C" EncodedJSValue JSC__JSFinalObject__tryCopySlots(JSFinalObject* source, JSGlobalObject* globalObject, Structure* shape)
{
    VM& vm = globalObject->vm();
    Structure* structure = source->structure();
    if (!hasSlotsInOrder(source) || shape->isDictionary() || slotCount(structure) != slotCount(shape))
        return {};
    auto valueAt = [&](size_t i) { return source->getDirect(offsetForPropertyNumber(i, structure->inlineCapacity())); };
    Butterfly* butterfly = shape->outOfLineCapacity() ? createOutOfLineStorage(vm, shape, valueAt) : nullptr;
    JSFinalObject* copy = JSFinalObject::createWithButterfly(vm, shape, butterfly);
    for (size_t i = 0; i < shape->inlineSize(); ++i)
        copy->putDirectWithoutBarrier(i, valueAt(i));
    vm.mutatorFence();
    return JSValue::encode(copy);
}

}
