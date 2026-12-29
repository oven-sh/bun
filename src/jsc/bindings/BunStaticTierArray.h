#pragma once

#include "root.h"
#include "BunStaticTierLikeness.h"
#include "BunClientData.h"

#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/JSArrayInlines.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ProxyObject.h>

namespace Bun {

// Spares the proxy behind an array a read of an element or of the length.
inline bool peekElement(JSC::JSObject* self, JSC::JSValue key, JSC::PropertySlot& slot)
{
    using Type = JSC::PropertySlot::InternalMethodType;
    if (self->type() != JSC::DerivedArrayType || (slot.internalMethodType() != Type::Get && slot.internalMethodType() != Type::HasProperty))
        return false;
    // An element that is an object may have no wrapper yet.
    auto* peek = slot.internalMethodType() == Type::HasProperty && key.isNumber() ? Bun__StaticTier__peekFlags : Bun__StaticTier__peek;
    auto value = JSC::JSValue::decode(peek(self, JSC::JSValue::encode(key)));
    if (!value)
        return false;
    slot.disableCaching();
    slot.setIsTaintedByOpaqueObject();
    slot.setValue(self, 0, value);
    return true;
}

inline bool peekElement(JSC::JSObject* self, JSC::PropertyName name, JSC::PropertySlot& slot)
{
    return name == JSC::Identifiers::lengthAtom() && peekElement(self, JSC::jsUndefined(), slot);
}

// The error for a number that is no length belongs to the realm of the caller.
inline bool putThroughProxy(JSC::JSCell* self, JSC::ProxyObject* proxy, JSC::JSGlobalObject* caller, JSC::PropertyName name, JSC::JSValue value, JSC::PutPropertySlot& slot)
{
    auto& vm = caller->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (name == JSC::Identifiers::lengthAtom() && value.isNumber() && !value.isUInt32AsAnyInt() && value.asNumber() && self->type() == JSC::DerivedArrayType && slot.thisValue() == self) [[unlikely]] {
        JSC::PropertyDescriptor length;
        asObject(self)->getOwnPropertyDescriptor(caller, name, length);
        RETURN_IF_EXCEPTION(scope, false);
        if (length.writable()) {
            JSC::throwRangeError(caller, scope, "Invalid array length"_s);
            return false;
        }
    }
    RELEASE_AND_RETURN(scope, proxy->methodTable()->put(proxy, caller, name, value, slot));
}

// clang-format off
#define FORWARD_TO_PROXY \
    static bool getOwnPropertySlot(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, JSC::PropertySlot& slot) { return peekElement(self, name, slot) || methods().getOwnPropertySlot(proxyOf(self), globalObject, name, slot); } \
    static bool getOwnPropertySlotByIndex(JSObject* self, JSC::JSGlobalObject* globalObject, unsigned index, JSC::PropertySlot& slot) { return peekElement(self, JSC::jsNumber(index), slot) || methods().getOwnPropertySlotByIndex(proxyOf(self), globalObject, index, slot); } \
    static bool put(JSCell* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, JSC::JSValue value, JSC::PutPropertySlot& slot) { return putThroughProxy(self, proxyOf(self), globalObject, name, value, slot); } \
    static bool putByIndex(JSCell* self, JSC::JSGlobalObject* globalObject, unsigned index, JSC::JSValue value, bool shouldThrow) { return proxyOf(self)->putByIndexCommon(globalObject, self, index, value, shouldThrow); } \
    static bool deleteProperty(JSCell* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, JSC::DeletePropertySlot& slot) { return methods().deleteProperty(proxyOf(self), globalObject, name, slot); } \
    static bool deletePropertyByIndex(JSCell* self, JSC::JSGlobalObject* globalObject, unsigned index) { return methods().deletePropertyByIndex(proxyOf(self), globalObject, index); } \
    static bool defineOwnProperty(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, const JSC::PropertyDescriptor& descriptor, bool shouldThrow) { return methods().defineOwnProperty(proxyOf(self), globalObject, name, descriptor, shouldThrow); } \
    static void getOwnPropertyNames(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::PropertyNameArrayBuilder& names, JSC::DontEnumPropertiesMode mode) { methods().getOwnPropertyNames(proxyOf(self), globalObject, names, mode); } \
    static bool preventExtensions(JSObject* self, JSC::JSGlobalObject* globalObject) { return methods().preventExtensions(proxyOf(self), globalObject); } \
    static bool isExtensible(JSObject* self, JSC::JSGlobalObject* globalObject) { return methods().isExtensible(proxyOf(self), globalObject); } \
    static bool setPrototype(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype, bool shouldThrow) { return methods().setPrototype(proxyOf(self), globalObject, prototype, shouldThrow); } \
    static JSC::JSValue getPrototype(JSObject* self, JSC::JSGlobalObject* globalObject) { return methods().getPrototype(proxyOf(self), globalObject); }
// clang-format on

// An array of the static tier, as the engine sees it. Native code does not take a proxy for an array, so this cell
// stands in front of one. Its storage never has an element, only the last known length, for JSArray::length().
class StaticTierArray final : public JSC::JSArray {
public:
    using Base = JSC::JSArray;
    static constexpr unsigned StructureFlags = (Base::StructureFlags | JSC::ProxyObject::StructureFlags) & ~JSC::OverridesGetCallData;
    static constexpr JSC::DestructionMode needsDestruction = JSC::DoesNotNeedDestruction;
    template<typename, JSC::SubspaceAccess> static JSC::CompleteSubspace* subspaceFor(JSC::VM& vm) { return &vm.cellSpace(); }

    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;

    // Without the IsArray bit, compiled code does not read `length` from the storage.
    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
    {
        return JSC::Structure::create(vm, globalObject, globalObject->arrayPrototype(), JSC::TypeInfo(JSC::DerivedArrayType, StructureFlags), info(), JSC::NonArrayWithSlowPutArrayStorage | JSC::MayHaveIndexedAccessors);
    }

    static StaticTierArray* create(JSC::VM& vm, JSC::Structure* structure, JSC::ProxyObject* proxy)
    {
        JSC::DeferGC deferGC(vm);
        auto* butterfly = JSC::Butterfly::create(vm, nullptr, 0, 0, true, JSC::indexingHeaderForArrayStorage(0, 0), JSC::ArrayStorage::sizeFor(0));
        auto* storage = butterfly->arrayStorage();
        storage->m_sparseMap.clear();
        storage->m_indexBias = storage->m_numValuesInVector = 0;
        auto* array = new (NotNull, JSC::allocateCell<StaticTierArray>(vm)) StaticTierArray(vm, structure, butterfly, proxy);
        array->finishCreation(vm);
        return array;
    }

    static JSC::ProxyObject* proxyOf(JSCell* self) { return uncheckedDowncast<StaticTierArray>(self)->m_proxy.get(); }
    void setKnownLength(unsigned length) { butterfly()->setPublicLength(length); }

    FORWARD_TO_PROXY

private:
    StaticTierArray(JSC::VM& vm, JSC::Structure* structure, JSC::Butterfly* butterfly, JSC::ProxyObject* proxy)
        : Base(vm, structure, butterfly)
        , m_proxy(proxy, JSC::WriteBarrierEarlyInit)
    {
    }

    static const JSC::MethodTable& methods() { return JSC::ProxyObject::info()->methodTable; }

    JSC::WriteBarrier<JSC::ProxyObject> m_proxy;
};

// Likewise for an error. It shares the subspace of ErrorInstance, so the proxy is its first property, under a private name.
class StaticTierError final : public JSC::ErrorInstance {
public:
    using Base = JSC::ErrorInstance;
    static constexpr unsigned StructureFlags = (Base::StructureFlags | JSC::ProxyObject::StructureFlags) & ~JSC::OverridesGetCallData;

    DECLARE_INFO;

    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
    {
        return JSC::Structure::create(vm, globalObject, globalObject->errorPrototype(), JSC::TypeInfo(JSC::ErrorInstanceType, StructureFlags), info(), JSC::NonArray | JSC::MayHaveIndexedAccessors);
    }

    static StaticTierError* create(JSC::VM& vm, JSC::Structure* structure, JSC::ProxyObject* proxy)
    {
        auto* error = new (NotNull, JSC::allocateCell<StaticTierError>(vm)) StaticTierError(vm, structure);
        error->JSNonFinalObject::finishCreation(vm);
        error->putDirect(vm, WebCore::builtinNames(vm).bunNativePtrPrivateName(), proxy, 0);
        return error;
    }

    static JSC::ProxyObject* proxyOf(JSCell* self) { return downcast<JSC::ProxyObject>(JSC::asObject(self)->getDirect(JSC::firstOutOfLineOffset)); }

    FORWARD_TO_PROXY

private:
    StaticTierError(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure, JSC::ErrorType::Error)
    {
    }

    static const JSC::MethodTable& methods() { return JSC::ProxyObject::info()->methodTable; }
};

#undef FORWARD_TO_PROXY

} // namespace Bun
