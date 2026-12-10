#pragma once

#include "root.h"

#include <JavaScriptCore/JSArrayInlines.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ProxyObject.h>

namespace Bun {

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

    void setKnownLength(unsigned length) { butterfly()->setPublicLength(length); }

    static bool getOwnPropertySlot(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, JSC::PropertySlot& slot) { return methods().getOwnPropertySlot(proxyOf(self), globalObject, name, slot); }
    static bool getOwnPropertySlotByIndex(JSObject* self, JSC::JSGlobalObject* globalObject, unsigned index, JSC::PropertySlot& slot) { return methods().getOwnPropertySlotByIndex(proxyOf(self), globalObject, index, slot); }
    static bool put(JSCell* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, JSC::JSValue value, JSC::PutPropertySlot& slot) { return methods().put(proxyOf(self), globalObject, name, value, slot); }
    static bool putByIndex(JSCell* self, JSC::JSGlobalObject* globalObject, unsigned index, JSC::JSValue value, bool shouldThrow) { return proxyOf(self)->putByIndexCommon(globalObject, self, index, value, shouldThrow); }
    static bool deleteProperty(JSCell* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, JSC::DeletePropertySlot& slot) { return methods().deleteProperty(proxyOf(self), globalObject, name, slot); }
    static bool deletePropertyByIndex(JSCell* self, JSC::JSGlobalObject* globalObject, unsigned index) { return methods().deletePropertyByIndex(proxyOf(self), globalObject, index); }
    static bool defineOwnProperty(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::PropertyName name, const JSC::PropertyDescriptor& descriptor, bool shouldThrow) { return methods().defineOwnProperty(proxyOf(self), globalObject, name, descriptor, shouldThrow); }
    static void getOwnPropertyNames(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::PropertyNameArrayBuilder& names, JSC::DontEnumPropertiesMode mode) { methods().getOwnPropertyNames(proxyOf(self), globalObject, names, mode); }
    static bool preventExtensions(JSObject* self, JSC::JSGlobalObject* globalObject) { return methods().preventExtensions(proxyOf(self), globalObject); }
    static bool isExtensible(JSObject* self, JSC::JSGlobalObject* globalObject) { return methods().isExtensible(proxyOf(self), globalObject); }
    static bool setPrototype(JSObject* self, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype, bool shouldThrow) { return methods().setPrototype(proxyOf(self), globalObject, prototype, shouldThrow); }
    static JSC::JSValue getPrototype(JSObject* self, JSC::JSGlobalObject* globalObject) { return methods().getPrototype(proxyOf(self), globalObject); }

private:
    StaticTierArray(JSC::VM& vm, JSC::Structure* structure, JSC::Butterfly* butterfly, JSC::ProxyObject* proxy)
        : Base(vm, structure, butterfly)
        , m_proxy(proxy, JSC::WriteBarrierEarlyInit)
    {
    }

    static const JSC::MethodTable& methods() { return JSC::ProxyObject::info()->methodTable; }
    static JSC::ProxyObject* proxyOf(JSCell* self) { return uncheckedDowncast<StaticTierArray>(self)->m_proxy.get(); }

    JSC::WriteBarrier<JSC::ProxyObject> m_proxy;
};

} // namespace Bun
