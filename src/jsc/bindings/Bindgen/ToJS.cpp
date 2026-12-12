#include "root.h"
#include "Bindgen/ExternTraits.h"
#include "Bindgen/SchemaStrings.h"
#include "BunClientData.h"
#include "JSBuffer.h"
#include "ZigGlobalObject.h"
#include "helpers.h"
#include "streams/JSReadableStream.h"
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ImmutablePropertyNames.h>
#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/NativeExecutable.h>
#include <JavaScriptCore/ObjectConstructor.h>

namespace Bun::Bindgen {
using namespace JSC;

EncodedJSValue createFunction(JSGlobalObject* globalObject, unsigned length, ASCIILiteral name, NativeFunction function)
{
    return JSValue::encode(JSFunction::create(getVM(globalObject), globalObject, length, name, function, ImplementationVisibility::Public));
}

EncodedJSValue createFunctionNamedAsBound(JSGlobalObject* globalObject, unsigned length, ASCIILiteral name, NativeFunction function)
{
    JSFunction* result = JSFunction::create(getVM(globalObject), globalObject, length, name, function, ImplementationVisibility::Public);
    uncheckedDowncast<NativeExecutable>(result->executable())->setIsNamedAsBound();
    return JSValue::encode(result);
}

EncodedJSValue rejectedPromiseUnlessContextIsStopped(JSGlobalObject* globalObject, ThrowScope& scope)
{
    if (auto* context = defaultGlobalObject(globalObject)->currentScriptExecutionContext(); context->isStopped() || context->isJSExecutionForbidden()) {
        TRY_CLEAR_EXCEPTION(scope, {});
        return JSValue::encode(JSPromise::create(getVM(globalObject), globalObject->promiseStructure()));
    }
    return JSValue::encode(JSPromise::rejectedPromiseWithCaughtException(globalObject, scope));
}

class BoundFunctionReplacement final : public JSFunction {
public:
    using Base = JSFunction;
    static constexpr unsigned StructureFlags = Base::StructureFlags & ~ImplementsDefaultHasInstance;
    static_assert(StructureFlags & ImplementsHasInstance);

    DECLARE_INFO;

    static BoundFunctionReplacement* create(VM& vm, JSGlobalObject* globalObject, Structure* structure, NativeExecutable* executable)
    {
        auto* function = new (NotNull, allocateCell<BoundFunctionReplacement>(vm)) BoundFunctionReplacement(vm, executable, globalObject, structure);
        function->finishCreation(vm);
        return function;
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject)
    {
        Structure* structure = Bun::createClassStructure(vm, globalObject, globalObject->functionPrototype(), TypeInfo(JSFunctionType, StructureFlags), info());
        ImmutablePropertyNames* names = globalObject->hostFunctionStructure()->listedImmutablePropertyNames();
        return names ? Structure::makeListedPropertiesImmutableTransition(vm, structure, *names) : structure;
    }

    static bool customHasInstance(JSObject*, JSGlobalObject* globalObject, JSValue value)
    {
        return defaultHasInstance(globalObject, value, jsUndefined());
    }

private:
    BoundFunctionReplacement(VM& vm, NativeExecutable* executable, JSGlobalObject* globalObject, Structure* structure)
        : Base(vm, executable, globalObject, structure)
    {
    }
};
static_assert(sizeof(BoundFunctionReplacement) == sizeof(JSFunction), "Allocated in JSFunction IsoSubspace");

const ClassInfo BoundFunctionReplacement::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(BoundFunctionReplacement) };

EncodedJSValue createBoundFunctionReplacement(JSGlobalObject* globalObject, unsigned length, ASCIILiteral name, NativeFunction function)
{
    VM& vm = getVM(globalObject);
    auto& cached = uncheckedDowncast<Zig::GlobalObject>(globalObject)->m_bindgenAdditions.m_boundFunctionReplacementStructure;
    if (!cached)
        cached.set(vm, globalObject, BoundFunctionReplacement::createStructure(vm, globalObject));
    NativeExecutable* executable = vm.getHostFunction(function, ImplementationVisibility::Public, NoIntrinsic, callHostFunctionAsConstructor, nullptr, length, name);
    return JSValue::encode(BoundFunctionReplacement::create(vm, globalObject, cached.get(), executable));
}

static NEVER_INLINE Structure* createReturnedDictionaryStructure(VM& vm, Zig::GlobalObject* globalObject, WriteBarrierStructureID& cached, unsigned firstMemberNameIndex, unsigned count)
{
    const Identifier* memberNames = schemaStrings(vm).memberNames(firstMemberNameIndex, count);
    Structure* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), count);
    for (unsigned i = 0; i < count; ++i) {
        PropertyOffset offset;
        structure = Structure::addPropertyTransition(vm, structure, memberNames[i], 0, offset);
        RELEASE_ASSERT(offset == static_cast<PropertyOffset>(i));
    }
    RELEASE_ASSERT(structure->inlineCapacity() == count);
    cached.set(vm, globalObject, structure);
    return structure;
}

// The members are named by Tables::memberNames, from `firstMemberNameIndex`. An empty value is a member that is absent.
static EncodedJSValue putMembers(VM& vm, JSObject* object, unsigned firstMemberNameIndex, const JSValue* values, size_t count)
{
    const Identifier* memberNames = schemaStrings(vm).memberNames(firstMemberNameIndex, count);
    // `values` keeps them alive.
    Vector<UniquedStringImpl*, 16> presentNames;
    Vector<EncodedJSValue, 16> presentValues;
    presentNames.reserveInitialCapacity(count);
    presentValues.reserveInitialCapacity(count);
    for (size_t i = 0; i < count; ++i) {
        if (!values[i])
            continue;
        presentNames.unsafeAppendWithoutCapacityCheck(memberNames[i].impl());
        presentValues.unsafeAppendWithoutCapacityCheck(JSValue::encode(values[i]));
    }
    object->putOwnDataPropertyBatching(vm, presentNames.mutableSpan().data(), presentValues.span().data(), presentNames.size());
    return JSValue::encode(object);
}

static NEVER_INLINE EncodedJSValue createObjectMemberByMember(JSGlobalObject* globalObject, unsigned firstMemberNameIndex, const JSValue* values, size_t count)
{
    JSObject* object = constructEmptyObject(globalObject, globalObject->objectPrototype(), std::min<unsigned>(count, JSFinalObject::maxInlineCapacity));
    return putMembers(getVM(globalObject), object, firstMemberNameIndex, values, count);
}

extern "C" NEVER_INLINE EncodedJSValue Bun__Bindgen__createObject(JSGlobalObject* globalObject, unsigned firstMemberNameIndex, unsigned dictionaryIndex, bool hasEveryMember, const JSValue* values, size_t count)
{
    VM& vm = getVM(globalObject);
    if (!hasEveryMember) {
        hasEveryMember = true;
        for (size_t i = 0; i < count; ++i)
            hasEveryMember &= !!values[i];
    }
    hasEveryMember &= count <= JSFinalObject::maxInlineCapacity;
    if (auto* owner = dynamicDowncast<Zig::GlobalObject>(globalObject); owner && hasEveryMember) [[likely]] {
        auto& cached = owner->m_bindgenAdditions.m_returnedDictionaryStructures[dictionaryIndex];
        Structure* structure = cached.get();
        if (!structure) [[unlikely]]
            structure = createReturnedDictionaryStructure(vm, owner, cached, firstMemberNameIndex, count);
        static_assert(sizeof(WriteBarrierBase<Unknown>) == sizeof(JSValue));
        return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(vm, structure, nullptr, reinterpret_cast<const WriteBarrierBase<Unknown>*>(values)));
    }
    return createObjectMemberByMember(globalObject, firstMemberNameIndex, values, count);
}

// The most common size. It is a constant here, which halves the instructions.
extern "C" EncodedJSValue Bun__Bindgen__createObjectOfTwo(JSGlobalObject* globalObject, unsigned firstMemberNameIndex, unsigned dictionaryIndex, EncodedJSValue first, EncodedJSValue second)
{
    if (auto* owner = dynamicDowncast<Zig::GlobalObject>(globalObject)) [[likely]] {
        Structure* structure = owner->m_bindgenAdditions.m_returnedDictionaryStructures[dictionaryIndex].get();
        if (structure && structure->inlineCapacity() == 2) [[likely]] {
            const EncodedJSValue values[] = { first, second };
            return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(getVM(globalObject), structure, nullptr, reinterpret_cast<const WriteBarrierBase<Unknown>*>(values)));
        }
    }
    const JSValue values[] = { JSValue::decode(first), JSValue::decode(second) };
    return Bun__Bindgen__createObject(globalObject, firstMemberNameIndex, dictionaryIndex, true, values, 2);
}

extern "C" EncodedJSValue Bun__Bindgen__createNullPrototypeObject(JSGlobalObject* globalObject, unsigned firstMemberNameIndex, const JSValue* values, size_t count)
{
    VM& vm = getVM(globalObject);
    JSObject* object = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    return putMembers(vm, object, firstMemberNameIndex, values, count);
}

extern "C" bool Bun__Bindgen__putRecordEntry(JSGlobalObject* globalObject, EncodedJSValue record, const uint8_t* key, size_t keyLength, EncodedJSValue value)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto name = Zig::convertUTF8ToString(std::span { key, keyLength });
    if (name.isNull()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return false;
    }
    asObject(JSValue::decode(record))->putDirectMayBeIndex(globalObject, Identifier::fromString(vm, name), JSValue::decode(value));
    RETURN_IF_EXCEPTION(scope, false);
    return true;
}

// Empty when the copy cannot be allocated.
extern "C" EncodedJSValue Bun__Bindgen__tryCopyString(JSGlobalObject* globalObject, const EncodedSlice* text)
{
    auto copy = Zig::toStringCopy(*text);
    if (copy.isNull() && text->len) [[unlikely]]
        return {};
    return JSValue::encode(jsString(getVM(globalObject), WTF::move(copy)));
}

extern "C" EncodedJSValue Bun__Bindgen__enumerationValueToJS(JSGlobalObject* globalObject, unsigned index)
{
    return JSValue::encode(schemaStrings(getVM(globalObject)).enumerationValue(index));
}

// `exceptionForInspection()` is not an exception check: the host function's own scope does that.
extern "C" bool Bun__Bindgen__exceptionPresenceMatches(JSGlobalObject* globalObject, bool shouldHaveException)
{
    VM& vm = getVM(globalObject);
    auto* exception = vm.exceptionForInspection();
    return shouldHaveException ? !!exception : !exception || vm.isTerminationException(exception);
}

extern "C" EncodedJSValue Bun__Bindgen__constructArrayFromValues(JSGlobalObject* globalObject, const JSValue* values, size_t count)
{
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), values, count));
}

// What a thunk holds a result to that is declared as an instance of a class without a `.bind.ts` file. The value is not empty.
extern "C" bool Bun__Bindgen__isArrayBuffer(EncodedJSValue value)
{
    auto* buffer = dynamicDowncast<JSArrayBuffer>(JSValue::decode(value));
    return buffer && !buffer->isShared();
}

extern "C" bool Bun__Bindgen__isBuffer(EncodedJSValue value)
{
    JSValue decoded = JSValue::decode(value);
    return decoded.isCell() && decoded.asCell()->type() == Uint8ArrayType && JSBuffer__isBuffer(decoded.asCell()->structure()->globalObject(), value);
}

extern "C" bool Bun__Bindgen__isReadableStream(EncodedJSValue value)
{
    return !!dynamicDowncast<WebCore::JSReadableStream>(JSValue::decode(value));
}

}
