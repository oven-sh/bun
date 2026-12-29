#include "ObjectBindings.h"
#include "BunClientData.h"
#include "JSEnvironmentVariableMap.h"
#include "helpers.h"
#include "napi.h"
#include <JavaScriptCore/AOTHost.h>
#include <JavaScriptCore/BigIntObject.h>
#include <JavaScriptCore/BooleanObject.h>
#include <JavaScriptCore/IteratorOperations.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSONCacheInlines.h>
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/JSObjectInlines.h>
#include <JavaScriptCore/NumberObject.h>
#include <JavaScriptCore/ObjectConstructorInlines.h>
#include <JavaScriptCore/PropertyNameArray.h>
#include <JavaScriptCore/PropertySlot.h>
#include <JavaScriptCore/SymbolObject.h>
#include <JavaScriptCore/JSGlobalObject.h>

namespace Bun {

using namespace JSC;

// this function does prototype lookups but stops at the object prototype,
// preventing a class of vulnerabilities where a badly written parser
// mutates `globalThis.Object.prototype`.
//
// TODO: this function sometimes returns false positives.
// see test cases in test-fs-rm.js where the `force` argument needs to throw
// when it is `undefined`, but implementing that code makes cases where `force`
// is omitted will make it think it is defined.
static bool getNonIndexPropertySlotPrototypePollutionMitigation(JSC::VM& vm, JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    // This method only supports non-index PropertyNames.
    ASSERT(!parseIndex(propertyName));
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* objectPrototype = nullptr;
    while (true) {
        Structure* structure = object->structureID().decode();
        if (!TypeInfo::overridesGetOwnPropertySlot(object->inlineTypeFlags())) [[likely]] {
            auto has = object->getOwnNonIndexPropertySlot(vm, structure, propertyName, slot);
            RETURN_IF_EXCEPTION(scope, false);
            if (has) return true;
        } else {
            bool hasSlot = structure->classInfoForCells()->methodTable.getOwnPropertySlot(object, globalObject, propertyName, slot);
            RETURN_IF_EXCEPTION(scope, false);
            if (hasSlot)
                return true;
            if (slot.isVMInquiry() && slot.isTaintedByOpaqueObject()) [[unlikely]]
                return false;
            if (object->type() == ProxyObjectType && slot.internalMethodType() == PropertySlot::InternalMethodType::HasProperty)
                return false;
        }
        JSValue prototype;
        if (!structure->typeInfo().overridesGetPrototype() || slot.internalMethodType() == PropertySlot::InternalMethodType::VMInquiry) [[likely]]
            prototype = object->getPrototypeDirect();
        else {
            prototype = object->getPrototype(globalObject);
            RETURN_IF_EXCEPTION(scope, false);
        }
        if (!prototype.isObject())
            return false;
        object = asObject(prototype);
        // -- If we reach the object prototype, we stop.
        if (objectPrototype == nullptr) {
            objectPrototype = globalObject->objectPrototype();
        }
        if (object == objectPrototype) {
            return false;
        }
    }

    return false;
}

// Returns empty for exception, returns deleted if not found.
// Be careful when handling the return value.
JSC::JSValue getIfPropertyExistsPrototypePollutionMitigationUnsafe(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSObject* object, const JSC::PropertyName& name)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto propertySlot = PropertySlot(object, PropertySlot::InternalMethodType::Get);
    auto isDefined = getNonIndexPropertySlotPrototypePollutionMitigation(vm, object, globalObject, name, propertySlot);

    if (!isDefined) {
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::decode(JSC::JSValue::ValueDeleted);
    }

    scope.assertNoExceptionExceptTermination();
    RETURN_IF_EXCEPTION(scope, {});
    JSValue value = propertySlot.getValue(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    return value;
}

JSC::JSValue getIfPropertyExistsPrototypePollutionMitigation(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSObject* object, const JSC::PropertyName& name)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto propertySlot = PropertySlot(object, PropertySlot::InternalMethodType::Get);
    auto isDefined = getNonIndexPropertySlotPrototypePollutionMitigation(vm, object, globalObject, name, propertySlot);
    RETURN_IF_EXCEPTION(scope, {});
    if (!isDefined) return JSC::jsUndefined();
    JSValue value = propertySlot.getValue(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    return value;
}

static void markObjectWithPrivateName(VM& vm, JSObject& object, const Identifier& privateName)
{
    // A WebAssembly GC object's Structure can't transition, and these objects aren't cloneable or transferable anyway.
    if (object.type() == WebAssemblyGCObjectType)
        return;
    if (object.getDirect(vm, privateName))
        return;
    object.putDirect(vm, privateName, jsBoolean(true), PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | 0);
}

void markAsUncloneable(VM& vm, JSObject& object)
{
    markObjectWithPrivateName(vm, object, WebCore::builtinNames(vm).isUncloneablePrivateName());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionMarkAsHostObject, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    if (auto* object = dynamicDowncast<JSFinalObject>(callFrame->argument(0)); object && !vm.hasCompiledCode())
        object->putDirect(vm, WebCore::builtinNames(vm).isUncloneablePrivateName(), hostObjectMark(), PropertyAttribute::DontEnum | 0);
    return encodedJSUndefined();
}

void markAsUntransferable(VM& vm, JSObject& object)
{
    markObjectWithPrivateName(vm, object, WebCore::builtinNames(vm).isUntransferablePrivateName());
}

extern "C" void JSC__JSObject__markAsUncloneable(JSObject* object, JSGlobalObject* globalObject) { markAsUncloneable(globalObject->vm(), *object); }
extern "C" void JSC__JSObject__markAsUntransferable(JSObject* object, JSGlobalObject* globalObject) { markAsUntransferable(globalObject->vm(), *object); }

extern "C" bool JSC__JSObject__isMarkedAsUncloneable(JSObject* object, JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    return object->structure()->hasNonEnumerableProperties() && object->getDirect(vm, WebCore::builtinNames(vm).isUncloneablePrivateName());
}

extern "C" bool JSC__JSObject__isMarkedAsUntransferable(JSObject* object, JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    return !!object->getDirect(vm, WebCore::builtinNames(vm).isUntransferablePrivateName());
}

extern "C" bool JSC__JSObject__isOrdinaryData(JSObject* object, JSGlobalObject* globalObject)
{
    const ClassInfo* info = object->classInfo();
    if (info == JSFinalObject::info() || info == Zig::NapiPrototype::info() || info == ObjectPrototype::info() || isProcessEnv(globalObject, object) || AOT::PropertyWalk::isCompiledObject(object))
        return true;
    VM& vm = globalObject->vm();
    if (!vm.hasCompiledCode()) [[likely]]
        return false;
    AOT::PropertyWalk::materializeLazyProperties(vm, object);
    return object->classInfo() == JSFinalObject::info();
}

static bool isLatin1(const EncodedSlice& text) { return !Zig::isTaggedUTF16Ptr(text.ptr) && !Zig::isTaggedUTF8Ptr(text.ptr); }
static std::span<const Latin1Character> latin1(const EncodedSlice& text) { return { byteCast<Latin1Character>(Zig::untag(text.ptr)), text.len }; }

static_assert(maxLengthOfCachedName == JSONCache::maxStringLengthForCache);

Identifier toIdentifier(VM& vm, std::span<const Latin1Character> name, NameIs guess)
{
    return guess == NameIs::Common ? Identifier::fromString(vm, vm.jsonCache().makeIdentifier(vm, name)) : Identifier::fromString(vm, name);
}

Identifier toIdentifier(VM& vm, const EncodedSlice& name, NameIs guess)
{
    if (isLatin1(name)) [[likely]]
        return toIdentifier(vm, latin1(name), guess);
    if (Zig::isTaggedUTF16Ptr(name.ptr))
        return Identifier::fromString(vm, Zig::toStringView(name).span16());
    return Identifier::fromString(vm, Zig::toStringCopy(name));
}

extern "C" PropertyNameArray* JSC__JSObject__ownEnumerableNames(JSObject* object, JSGlobalObject* globalObject, bool skipsElementsOfArray)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    PropertyNameArrayBuilder found(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    if (skipsElementsOfArray && object->inherits<JSArray>())
        object->getOwnNonIndexPropertyNames(globalObject, found, DontEnumPropertiesMode::Exclude);
    else
        object->methodTable()->getOwnPropertyNames(object, globalObject, found, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return found.releaseData().leakRef();
}

static_assert(sizeof(Identifier) == sizeof(StringImpl*) && std::is_trivially_copyable_v<FfiSlice<const StringImpl*>>);

extern "C" FfiSlice<const StringImpl*> JSC__PropertyNameArray__names(PropertyNameArray& names)
{
    auto all = names.propertyNameVector().span();
    return { std::bit_cast<const StringImpl* const*>(all.data()), all.size() };
}

extern "C" FfiSlice<const StringImpl*> JSC__PropertyNameArray__identifiers(PropertyNameArray& names) { return JSC__PropertyNameArray__names(names); }

extern "C" void JSC__PropertyNameArray__deref(PropertyNameArray* names) { names->deref(); }

extern "C" StringImpl* JSC__Identifier__fromStringImpl(JSGlobalObject* globalObject, StringImpl& name)
{
    return Identifier::fromString(globalObject->vm(), String(name)).releaseImpl().leakRef();
}

extern "C" bool JSC__Identifier__isIndex(const Identifier& name) { return !!parseIndex(name); }

extern "C" EncodedJSValue JSC__JSObject__getDirectByIdentifier(JSObject* object, JSGlobalObject* globalObject, const Identifier& name)
{
    return JSValue::encode(object->getDirect(globalObject->vm(), name));
}

extern "C" EncodedJSValue JSC__JSObject__getFromFresh(JSObject* object, JSGlobalObject* globalObject, const Identifier& name)
{
    if (auto index = parseIndex(name)) [[unlikely]] {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
        JSValue element = object->getDirectIndex(globalObject, *index);
        scope.assertNoExceptionExceptTermination();
        return JSValue::encode(element);
    }
    return JSValue::encode(object->getDirect(globalObject->vm(), name));
}

extern "C" void JSC__JSObject__putUnderRegisteredSymbol(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& key, EncodedJSValue value)
{
    VM& vm = globalObject->vm();
    auto symbol = WTF::SymbolRegistry::symbolForKey(*Zig::toStringView(key).toStringWithoutCopying().impl());
    object->putDirect(vm, Identifier::fromUid(vm, symbol.ptr()), JSValue::decode(value));
}

extern "C" JSObject* JSC__JSGlobalObject__objectPrototype(JSGlobalObject* globalObject) { return globalObject->objectPrototype(); }

extern "C" PropertyNameArray* JSC__JSObject__ownKeys(JSObject* object, JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    PropertyNameArrayBuilder found(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    object->methodTable()->getOwnPropertyNames(object, globalObject, found, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return found.releaseData().leakRef();
}

static bool findOwnEnumerable(JSObject* object, JSGlobalObject* globalObject, PropertyName name, PropertySlot& slot)
{
    return object->methodTable()->getOwnPropertySlot(object, globalObject, name, slot) && !(slot.attributes() & PropertyAttribute::DontEnum);
}

extern "C" bool JSC__JSObject__isOwnEnumerable(JSObject* object, JSGlobalObject* globalObject, const Identifier& name)
{
    PropertySlot slot(object, PropertySlot::InternalMethodType::GetOwnProperty);
    return findOwnEnumerable(object, globalObject, name, slot);
}

extern "C" EncodedJSValue JSC__JSObject__getIfOwnEnumerable(JSObject* object, JSGlobalObject* globalObject, const Identifier& name)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    PropertySlot slot(object, PropertySlot::InternalMethodType::GetOwnProperty);
    bool found = findOwnEnumerable(object, globalObject, name, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (!found)
        return {};
    RELEASE_AND_RETURN(scope, JSValue::encode(slot.isTaintedByOpaqueObject() ? object->get(globalObject, name) : slot.getValue(globalObject, name)));
}

extern "C" EncodedJSValue JSC__JSObject__ownConstructor(JSObject* object, JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    PropertySlot slot(object, PropertySlot::InternalMethodType::GetOwnProperty);
    bool found = object->methodTable()->getOwnPropertySlot(object, globalObject, JSC::Identifiers::constructorAtom(), slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (!found)
        return {};
    RELEASE_AND_RETURN(scope, JSValue::encode(slot.getValue(globalObject, JSC::Identifiers::constructorAtom())));
}

extern "C" EncodedJSValue JSC__JSObject__prototype(JSObject* object, JSGlobalObject* globalObject)
{
    return JSValue::encode(object->getPrototype(globalObject));
}

extern "C" EncodedJSValue JSC__JSObject__iteratorProperty(JSObject* object, JSGlobalObject* globalObject)
{
#if ENABLE(AOT)
    if (AOT::PropertyWalk::isCompiledObject(object) && AOT::PropertyWalk::isKnownNotToBeIterable(object))
        return {};
#endif
    JSValue property = object->get(globalObject, JSC::Identifiers::iteratorSymbol());
    return property.isUndefinedOrNull() ? EncodedJSValue {} : JSValue::encode(property);
}

extern "C" void JSC__JSObject__putToStringTag(JSObject* object, JSGlobalObject* globalObject, JSString* tag, bool isWritable)
{
    VM& vm = globalObject->vm();
    object->putDirect(vm, JSC::Identifiers::toStringTagSymbol(), tag, PropertyAttribute::DontEnum | (isWritable ? PropertyAttribute::None : PropertyAttribute::ReadOnly));
}

extern "C" void JSC__JSObject__putUnderNewSymbol(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& description, EncodedJSValue value)
{
    VM& vm = globalObject->vm();
    auto* symbol = Symbol::createWithDescription(vm, Zig::toStringView(description).toString());
    object->putDirect(vm, Identifier::fromUid(symbol->privateName()), JSValue::decode(value));
}

extern "C" void JSC__JSObject__putConstructor(JSObject* prototype, JSGlobalObject* globalObject, const EncodedSlice& name, NativeFunction call)
{
    VM& vm = globalObject->vm();
    auto* constructor = JSFunction::create(vm, globalObject, 0, Zig::toStringView(name).toString(), call, ImplementationVisibility::Public);
    constructor->putDirect(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    prototype->putDirect(vm, JSC::Identifiers::constructorAtom(), constructor, PropertyAttribute::DontEnum | 0);
}

extern "C" void JSC__JSObject__putHiddenGetter(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name, NativeFunction getter)
{
    VM& vm = globalObject->vm();
    auto identifier = Identifier::fromString(vm, Zig::toStringView(name).toString());
    auto* function = JSFunction::create(vm, globalObject, 0, makeString("get "_s, identifier.string()), getter, ImplementationVisibility::Public);
    object->putDirectAccessor(globalObject, identifier, GetterSetter::create(vm, globalObject, function, nullptr), PropertyAttribute::DontEnum | PropertyAttribute::Accessor);
}

extern "C" JSObject* JSC__createIteratorResultObject(JSGlobalObject* globalObject, EncodedJSValue value, bool isDone)
{
    static_assert(iteratorResultObjectValuePropertyOffset == 0 && iteratorResultObjectDonePropertyOffset == 1);
    const EncodedJSValue slots[] = { value, JSValue::encode(jsBoolean(isDone)) };
    Structure* structure = globalObject->iteratorResultObjectStructure();
    // This also makes the size a constant, which it is not in createIteratorResultObject().
    RELEASE_ASSERT(structure->inlineCapacity() == std::size(slots));
    [[clang::always_inline]] return JSFinalObject::createWithButterflyCopyingInlineStorage(globalObject->vm(), structure, nullptr, reinterpret_cast<const WriteBarrierBase<Unknown>*>(slots));
}

static EncodedJSValue getOwnProperty(JSObject* object, JSGlobalObject* globalObject, PropertyName name)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    PropertySlot slot(object, PropertySlot::InternalMethodType::Get);
    bool found = object->methodTable()->getOwnPropertySlot(object, globalObject, name, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (!found)
        return {};
    RELEASE_AND_RETURN(scope, JSValue::encode(slot.getValue(globalObject, name)));
}

extern "C" EncodedJSValue JSC__JSObject__getOwnProperty(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name)
{
    return getOwnProperty(object, globalObject, toIdentifier(globalObject->vm(), name, NameIs::Common));
}

extern "C" EncodedJSValue JSC__JSObject__getOwnPropertyByImpl(JSObject* object, JSGlobalObject* globalObject, StringImpl& name)
{
    if (name.isAtom()) [[likely]]
        return getOwnProperty(object, globalObject, static_cast<AtomStringImpl*>(&name));
    return getOwnProperty(object, globalObject, Identifier::fromString(globalObject->vm(), String(name)));
}

static EncodedJSValue getProperty(JSObject* object, JSGlobalObject* globalObject, const Identifier& name)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue value = object->get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(value);
}

extern "C" EncodedJSValue JSC__JSObject__getProperty(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name)
{
    return getProperty(object, globalObject, toIdentifier(globalObject->vm(), name, NameIs::Common));
}

extern "C" EncodedJSValue JSC__JSObject__getPropertyByImpl(JSObject* object, JSGlobalObject* globalObject, StringImpl& name)
{
    return getProperty(object, globalObject, Identifier::fromString(globalObject->vm(), String(name)));
}

extern "C" EncodedJSValue JSC__JSObject__getPropertyIfExists(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name)
{
    return JSValue::encode(object->getIfPropertyExists(globalObject, toIdentifier(globalObject->vm(), name, NameIs::Common)));
}

extern "C" EncodedJSValue JSC__constructArrayPair(JSGlobalObject* globalObject, EncodedJSValue first, EncodedJSValue second)
{
    return JSValue::encode(constructArrayPair(globalObject, JSValue::decode(first), JSValue::decode(second)));
}

extern "C" EncodedJSValue JSC__JSObject__getIfExistsNamedBy(JSObject* object, JSGlobalObject* globalObject, JSString* atom)
{
    JSValue value = object->getIfPropertyExists(globalObject, PropertyName(static_cast<AtomStringImpl*>(atom->tryGetValueImpl())));
    ensureStillAliveHere(atom);
    return JSValue::encode(value);
}

extern "C" EncodedJSValue JSC__JSObject__getOption(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name)
{
    VM& vm = globalObject->vm();
    auto value = JSValue::encode(getIfPropertyExistsPrototypePollutionMitigationUnsafe(vm, globalObject, object, toIdentifier(vm, name, NameIs::Common)));
    return value == JSValue::ValueDeleted ? EncodedJSValue {} : value;
}

extern "C" EncodedJSValue JSC__JSObject__getOptionByRegisteredSymbol(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name)
{
    VM& vm = globalObject->vm();
    auto key = Identifier::fromUid(WTF::SymbolRegistry::symbolForKey(*Zig::toStringCopy(name).impl()));
    auto value = JSValue::encode(getIfPropertyExistsPrototypePollutionMitigationUnsafe(vm, globalObject, object, key));
    return value == JSValue::ValueDeleted ? EncodedJSValue {} : value;
}

extern "C" EncodedJSValue JSC__JSObject__getDirectData(JSObject* object, JSGlobalObject* globalObject, JSString* atom)
{
    unsigned attributes = 0;
    JSValue value = object->getDirect(globalObject->vm(), static_cast<AtomStringImpl*>(atom->tryGetValueImpl()), attributes);
    ensureStillAliveHere(atom);
    return attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue ? EncodedJSValue {} : JSValue::encode(value);
}

extern "C" bool JSC__JSObject__setProperty(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name, EncodedJSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    PutPropertySlot slot(object);
    object->methodTable()->put(object, globalObject, toIdentifier(globalObject->vm(), name, NameIs::Common), JSValue::decode(value), slot);
    return !scope.exception();
}

static bool objectPrototypeMayHaveEnumerableProperties(JSGlobalObject* globalObject)
{
    Structure* structure = globalObject->objectPrototype()->structure();
    bool found = hasIndexedProperties(structure->indexingType());
    structure->forEachProperty(globalObject->vm(), [&](const PropertyTableEntry& entry) {
        found |= !(entry.attributes() & PropertyAttribute::DontEnum);
        return !found;
    });
    return found;
}

extern "C" EncodedJSValue JSC__JSObject__copyEnumerableProperties(JSObject* object, JSGlobalObject* globalObject, bool includesInherited)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (object->structure()->canPerformFastPropertyEnumerationCommon()
        && object->getPrototypeDirect() == globalObject->objectPrototype()
        && !(includesInherited && objectPrototypeMayHaveEnumerableProperties(globalObject))) {
        if (JSObject* clone = tryCreateObjectViaCloning(vm, globalObject, object))
            return JSValue::encode(clone);
    }
    PropertyNameArrayBuilder names(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    if (includesInherited)
        object->getPropertyNames(globalObject, names, DontEnumPropertiesMode::Exclude);
    else
        object->methodTable()->getOwnPropertyNames(object, globalObject, names, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* copy = constructEmptyObject(globalObject);
    for (const auto& name : names) {
        JSValue value = object->get(globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        copy->putDirectMayBeIndex(globalObject, name, value);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(copy);
}

// Empty if it is done.
extern "C" EncodedJSValue JSC__JSObject__valueOfIteratorResult(JSObject* result, JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto [done, value] = getIteratorResult(globalObject, result, IteratorDoneValue::Skip);
    RETURN_IF_EXCEPTION(scope, {});
    return done.toBoolean(globalObject) ? encodedJSValue() : JSValue::encode(value);
}

extern "C" EncodedJSValue JSC__GetterSetter__callGetter(GetterSetter* accessor, JSGlobalObject* globalObject, JSObject* thisObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue result = accessor->callGetter(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(result);
}

// For an array, a Map or a Set.
extern "C" bool JSC__JSObject__mayHaveEnumerableNames(JSObject* collection)
{
    Structure* structure = collection->structure();
    if (structure->maxOffset() != invalidOffset || structure->hasNonReifiedStaticProperties())
        return true;
    return collection->type() != ArrayType && (collection->type() == DerivedArrayType || hasIndexedProperties(structure->indexingType()));
}

// As JSObject::getOwnPropertySlotByIndex() finds it, for a final object or an array.
static NEVER_INLINE EncodedJSValue elementInAnyStorage(JSObject* object, uint32_t index)
{
    if (JSValue value = object->tryGetIndexQuickly(index))
        return JSValue::encode(value);
    if (!hasAnyArrayStorage(object->indexingType()))
        return {};
    ArrayStorage* storage = object->butterfly()->arrayStorage();
    SparseArrayValueMap* map = storage->m_sparseMap.get();
    if (!map || index >= storage->length() || index < storage->vectorLength())
        return {};
    auto entry = map->find(index);
    return entry == map->notFound() ? EncodedJSValue {} : JSValue::encode(entry->get());
}

extern "C" EncodedJSValue JSC__JSObject__directElement(JSObject* object, uint32_t index)
{
    if (hasContiguous(object->indexingType()) && index < object->butterfly()->publicLength()) [[likely]]
        return JSValue::encode(object->butterfly()->contiguous().atUnsafe(index).get());
    return elementInAnyStorage(object, index);
}

extern "C" bool JSC__JSObject__hasElements(JSObject* object) { return hasIndexedProperties(object->indexingType()) && object->canHaveExistingOwnIndexedProperties(); }

extern "C" uint32_t JSC__JSObject__endOfDenseElements(JSObject* object) { return std::min(object->getArrayLength(), object->getVectorLength()); }

static SparseArrayValueMap* sparseMapOf(JSObject* object) { return hasAnyArrayStorage(object->indexingType()) ? object->butterfly()->arrayStorage()->m_sparseMap.get() : nullptr; }

extern "C" uint32_t JSC__JSObject__sparseElementCount(JSObject* object)
{
    SparseArrayValueMap* map = sparseMapOf(object);
    return map ? map->size() : 0;
}

extern "C" uint32_t JSC__JSObject__copySparseIndices(JSObject* object, bool onlyEnumerable, uint32_t* indices)
{
    uint32_t count = 0;
    if (SparseArrayValueMap* map = sparseMapOf(object)) {
        for (auto& entry : *map) {
            if (!onlyEnumerable || !(entry.attributes() & PropertyAttribute::DontEnum))
                indices[count++] = entry.index();
        }
    }
    return count;
}

// No index from `index` up to the result has an element.
extern "C" uint32_t JSC__JSArray__skipHoles(JSArray* array, uint32_t index, uint32_t end)
{
    for (unsigned endOfVector = std::min(end, array->getVectorLength()); index < endOfVector; ++index) {
        if (array->tryGetIndexQuickly(index))
            return index;
    }
    SparseArrayValueMap* map = sparseMapOf(array);
    if (!map || index == end)
        return end;
    // Going through the whole map is cheaper once the gap is longer than the map.
    for (size_t probes = map->size(); probes && index < end; --probes, ++index) {
        if (map->contains(index))
            return index;
    }
    for (auto& entry : *map) {
        if (entry.index() >= index)
            end = std::min(end, entry.index());
    }
    return end;
}

extern "C" bool JSC__JSObject__putDirectMayBeIndex(JSObject* object, JSGlobalObject* globalObject, const EncodedSlice& name, EncodedJSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (auto index = isLatin1(name) ? parseIndex(latin1(name)) : std::nullopt)
        object->putDirectIndex(globalObject, *index, JSValue::decode(value));
    else
        object->putDirectMayBeIndex(globalObject, toIdentifier(vm, name, NameIs::Rare), JSValue::decode(value));
    return !scope.exception();
}

extern "C" StringImpl* JSC__Identifier__create(JSGlobalObject* globalObject, const EncodedSlice& name)
{
    return toIdentifier(globalObject->vm(), name, NameIs::Rare).releaseImpl().leakRef();
}

extern "C" JSString* JSC__JSString__createAtom(JSGlobalObject* globalObject, const EncodedSlice& text)
{
    return jsString(globalObject->vm(), toIdentifier(globalObject->vm(), text, NameIs::Rare).releaseImpl());
}

extern "C" bool JSC__JSObject__putDirectByIdentifier(JSObject* object, JSGlobalObject* globalObject, const Identifier& name, EncodedJSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    object->putDirectMayBeIndex(globalObject, name, JSValue::decode(value));
    return !scope.exception();
}

extern "C" bool JSC__JSObject__putDirectUnderAtom(JSObject* object, JSGlobalObject* globalObject, JSString* atom, EncodedJSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    object->putDirectMayBeIndex(globalObject, PropertyName(static_cast<AtomStringImpl*>(atom->tryGetValueImpl())), JSValue::decode(value));
    ensureStillAliveHere(atom);
    return !scope.exception();
}

extern "C" void JSC__ErrorInstance__putUnderAtom(EncodedJSValue error, JSGlobalObject* globalObject, JSString* atom, EncodedJSValue value)
{
    PropertyName name(static_cast<AtomStringImpl*>(atom->tryGetValueImpl()));
    RELEASE_ASSERT(!parseIndex(name));
    downcast<ErrorInstance>(JSValue::decode(error))->putDirect(globalObject->vm(), name, JSValue::decode(value));
    ensureStillAliveHere(atom);
}

extern "C" bool JSC__JSObject__putDirectNamedBy(JSObject* object, JSGlobalObject* globalObject, JSString* name, EncodedJSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto* impl = name->tryGetValueImpl();
    RefPtr latin1IfPossible = impl && !impl->is8Bit() && !impl->isAtom() ? AtomStringImpl::add(impl->span16()) : nullptr;
    // toIdentifier() lets go of the last string that it was asked about, which can run the finalizer of an addon.
    auto atom = name->toAtomString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    object->putDirectMayBeIndex(globalObject, atom.data, JSValue::decode(value));
    return !scope.exception();
}

extern "C" bool JSC__JSWrapperObject__isInstance(EncodedJSValue encodedValue)
{
    JSValue value = JSValue::decode(encodedValue);
    return value && (value.inherits<StringObject>() || value.inherits<NumberObject>() || value.inherits<BooleanObject>() || value.inherits<BigIntObject>() || value.inherits<SymbolObject>());
}

extern "C" EncodedJSValue JSC__JSWrapperObject__internalValue(JSWrapperObject* object) { return JSValue::encode(object->internalValue()); }

}
