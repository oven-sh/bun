/*
 * Copyright (C) 2016-2022 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "JSInternalFieldObjectImpl.h"

namespace JSC {

class ProxyObject final : public JSInternalFieldObjectImpl<2> {
public:
    using Base = JSInternalFieldObjectImpl<2>;

    static constexpr unsigned StructureFlags = Base::StructureFlags | OverridesGetOwnPropertySlot | OverridesGetOwnPropertyNames | OverridesGetPrototype | OverridesGetCallData | OverridesPut | OverridesIsExtensible | InterceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero | ProhibitsPropertyCaching;

    enum class Field : uint32_t {
        Target = 0,
        Handler,
    };
    static_assert(numberOfInternalFields == 2);
    static std::array<JSValue, numberOfInternalFields> initialValues()
    {
        return { {
            jsNull(),
            jsUndefined(),
        } };
    }

    enum class HandlerTrap : uint8_t {
        Has = 0,
        Get,
        GetOwnPropertyDescriptor,
        OwnKeys,
        Set,
        Apply,
        DefineProperty,
        DeleteProperty,
        PreventExtensions,
        IsExtensible,
        SetPrototypeOf,
        GetPrototypeOf,
        Construct,
    };

    static constexpr unsigned numberOfCachedHandlerTrapsOffsets = static_cast<unsigned>(HandlerTrap::Construct) + 1;

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.proxyObjectSpace<mode>();
    }

    static ProxyObject* create(JSGlobalObject* globalObject, JSValue target, JSValue handler)
    {
        VM& vm = getVM(globalObject);
        Structure* structure = ProxyObject::structureForTarget(globalObject, target);
        ProxyObject* proxy = new (NotNull, allocateCell<ProxyObject>(vm)) ProxyObject(vm, structure);
        proxy->finishCreation(vm, globalObject, target, handler);
        return proxy;
    }

    inline static Structure* createStructure(VM&, JSGlobalObject*, JSValue, bool);

    DECLARE_EXPORT_INFO;

    DECLARE_VISIT_CHILDREN;

    JSObject* target() const { return uncheckedDowncast<JSObject>(internalField(Field::Target).get()); }
    JSValue handler() const { return internalField(Field::Handler).get(); }

    static void validateNegativeHasTrapResult(JSGlobalObject*, JSObject*, PropertyName);
    static void validatePositiveSetTrapResult(JSGlobalObject*, JSObject*, PropertyName, JSValue putValue);
    static void validatePositiveDeleteTrapResult(JSGlobalObject*, JSObject*, PropertyName);
    static void validateGetTrapResult(JSGlobalObject*, JSValue trapResult, JSObject*, PropertyName);
#if ENABLE(AOT)
    // For a caller that has read the trap off the handler itself. The target and the handler are those that the proxy had before that read.
    JS_EXPORT_PRIVATE static JSValue getWithTrap(JSGlobalObject*, JSObject* target, JSObject* handler, JSValue trap, JSValue key, JSValue receiver);
    JS_EXPORT_PRIVATE static void validateGetTrapResultWhereBound(JSGlobalObject*, JSValue trapResult, JSObject* target, JSValue key);
    JS_EXPORT_PRIVATE static bool hasWithTrap(JSGlobalObject*, JSObject* target, JSObject* handler, JSValue trap, JSValue key);
    JS_EXPORT_PRIVATE static void setWithTrap(JSGlobalObject*, JSObject* target, JSObject* handler, JSValue trap, JSValue key, JSValue putValue, JSValue receiver, bool shouldThrow);
    // The steps after the trap call.
    JS_EXPORT_PRIVATE static bool finishHas(JSGlobalObject*, JSValue trapResult, JSObject* target, JSValue key);
    JS_EXPORT_PRIVATE static void finishSet(JSGlobalObject*, JSValue trapResult, JSObject* target, JSValue key, JSValue putValue, bool shouldThrow);
    // The trap returned true.
    JS_EXPORT_PRIVATE static void finishDelete(JSGlobalObject*, JSObject* target, JSValue key);
    // Validates the getOwnPropertyDescriptor trap's result against the target. Returns whether it describes a property.
    JS_EXPORT_PRIVATE static bool hasOwnByAnswerOfTrap(JSGlobalObject*, JSObject* target, JSValue key, JSValue trapResult);
#endif

    static bool put(JSCell*, JSGlobalObject*, PropertyName, JSValue, PutPropertySlot&);
    static bool putByIndex(JSCell*, JSGlobalObject*, unsigned propertyName, JSValue, bool shouldThrow);
    bool putByIndexCommon(JSGlobalObject*, JSValue thisValue, unsigned propertyName, JSValue putValue, bool shouldThrow);
    JSValue performGetPrototype(JSGlobalObject*);
    void revoke(VM&);
    NODELETE bool isRevoked() const;

    const WriteBarrier<Unknown>& internalField(Field field) const LIFETIME_BOUND { return Base::internalField(static_cast<uint32_t>(field)); }
    WriteBarrier<Unknown>& internalField(Field field) LIFETIME_BOUND { return Base::internalField(static_cast<uint32_t>(field)); }

    static constexpr ptrdiff_t offsetOfHandlerStructureID() { return OBJECT_OFFSETOF(ProxyObject, m_handlerStructureID); }
    static constexpr ptrdiff_t offsetOfHandlerPrototypeStructureID() { return OBJECT_OFFSETOF(ProxyObject, m_handlerPrototypeStructureID); }
    static constexpr ptrdiff_t offsetOfHandlerTrapsOffsetsCache() { return OBJECT_OFFSETOF(ProxyObject, m_handlerTrapsOffsetsCache); }
    static constexpr uint64_t emptyHandlerTrapsOffsetsCacheWord() { return std::bit_cast<uint64_t>(std::array<ProxyHandlerOffset, sizeof(uint64_t)> { }); }

    JSObject* getHandlerTrap(JSGlobalObject*, JSObject*, CallData&, const Identifier&, HandlerTrap);
    inline JSObject* callTargetIfKnownToHaveNoApplyTrap();
    NODELETE bool forwardsGetOwnPropertyNamesToTarget(DontEnumPropertiesMode);
    inline bool forwardsOwnPropertyDefinitionToTarget();

private:
    // A trap offset in one byte, so that a cache entry for every trap fits in ProxyObject's size class.
    class ProxyHandlerOffset {
    public:
        enum class State : uint8_t {
            HasCachedOffset,
            HasNoTrap,
            NeedsFullLookup,
        };

        constexpr ProxyHandlerOffset() = default;

        explicit constexpr ProxyHandlerOffset(PropertyOffset offset)
            : m_value(encode(offset))
        {
        }

        State state() const
        {
            if (m_value == hasNoTrapValue)
                return State::HasNoTrap;
            if (m_value == needsFullLookupValue)
                return State::NeedsFullLookup;
            return State::HasCachedOffset;
        }

        PropertyOffset offset() const
        {
            ASSERT(state() == State::HasCachedOffset);
            return m_value;
        }

#if ENABLE(AOT)
        // For a handler that is a compiled object the byte names a field of it: twice the number of the field, plus one where nothing
        // was found while the slot of the field was empty. A field whose number does not fit is not cached.
        static constexpr ProxyHandlerOffset forFieldOfCompiledHandler(unsigned field, bool foundNothingWhileEmpty)
        {
            ProxyHandlerOffset result;
            if (field < hasNoTrapValue / 2)
                result.m_value = static_cast<uint8_t>(field * 2 + foundNothingWhileEmpty);
            return result;
        }

        unsigned fieldOfCompiledHandler() const
        {
            ASSERT(state() == State::HasCachedOffset);
            return m_value >> 1;
        }

        bool missedWithEmptyHandlerField() const
        {
            ASSERT(state() == State::HasCachedOffset);
            return m_value & 1;
        }
#endif

    private:
        static constexpr uint8_t needsFullLookupValue = std::numeric_limits<uint8_t>::max();
        static constexpr uint8_t hasNoTrapValue = needsFullLookupValue - 1;

        static constexpr uint8_t encode(PropertyOffset offset)
        {
            if (!isValidOffset(offset))
                return hasNoTrapValue;
            if (static_cast<uint32_t>(offset) >= static_cast<uint32_t>(hasNoTrapValue))
                return needsFullLookupValue;
            return static_cast<uint8_t>(offset);
        }

        uint8_t m_value { needsFullLookupValue };
    };

    JS_EXPORT_PRIVATE ProxyObject(VM&, Structure*);
    JS_EXPORT_PRIVATE void finishCreation(VM&, JSGlobalObject*, JSValue target, JSValue handler);
    JS_EXPORT_PRIVATE static Structure* structureForTarget(JSGlobalObject*, JSValue target);

    bool isCallableProxy() const { return inlineTypeFlags() & ImplementsDefaultHasInstance; }
    bool isConstructibleProxy() const { return TypeInfo::perCellBit(inlineTypeFlags()); }

    bool isHandlerTrapsCacheValid(JSObject* handler);
    template<typename... Traps> bool isKnownToHaveNoHandlerTraps(Traps...);
#if ENABLE(AOT)
    JS_EXPORT_PRIVATE bool isCachedTrapFieldEmpty(JSObject* handler, HandlerTrap);
    JSObject* getTrapOfCompiledHandler(JSGlobalObject*, JSObject* handler, CallData&, const Identifier&, HandlerTrap);
    bool tryCopyCachedTraps(VM&, JSObject* handler);
    void cacheTrapForStructure(JSObject* handler, HandlerTrap);
#endif
    NODELETE void clearHandlerTrapsOffsetsCache();

    static bool getOwnPropertySlot(JSObject*, JSGlobalObject*, PropertyName, PropertySlot&);
    static bool getOwnPropertySlotByIndex(JSObject*, JSGlobalObject*, unsigned propertyName, PropertySlot&);
    NODELETE static CallData getCallData(JSCell*);
    NODELETE static CallData getConstructData(JSCell*);
    static bool deleteProperty(JSCell*, JSGlobalObject*, PropertyName, DeletePropertySlot&);
    static bool deletePropertyByIndex(JSCell*, JSGlobalObject*, unsigned propertyName);
    static bool preventExtensions(JSObject*, JSGlobalObject*);
    static bool isExtensible(JSObject*, JSGlobalObject*);
    static bool defineOwnProperty(JSObject*, JSGlobalObject*, PropertyName, const PropertyDescriptor&, bool shouldThrow);
    static void getOwnPropertyNames(JSObject*, JSGlobalObject*, PropertyNameArrayBuilder&, DontEnumPropertiesMode);
    static bool setPrototype(JSObject*, JSGlobalObject*, JSValue prototype, bool shouldThrowIfCantSet);
    static JSValue getPrototype(JSObject*, JSGlobalObject*);

    bool getOwnPropertySlotCommon(JSGlobalObject*, PropertyName, PropertySlot&);
    bool performInternalMethodGetOwnProperty(JSGlobalObject*, PropertyName, PropertySlot&);
    static bool finishGetOwnProperty(JSGlobalObject*, JSObject* slotBase, JSObject* target, PropertyName, JSValue trapResult, PropertySlot&);
    bool performGet(JSGlobalObject*, PropertyName, PropertySlot&);
    bool performHasProperty(JSGlobalObject*, PropertyName, PropertySlot&);
    template <typename DefaultDeleteFunction>
    bool performDelete(JSGlobalObject*, PropertyName, DefaultDeleteFunction);
    template <typename PerformDefaultPutFunction>
    bool performPut(JSGlobalObject*, JSValue putValue, JSValue thisValue, PropertyName, PerformDefaultPutFunction, bool shouldThrow);
    bool performPreventExtensions(JSGlobalObject*);
    bool performIsExtensible(JSGlobalObject*);
    bool performDefineOwnProperty(JSGlobalObject*, PropertyName, const PropertyDescriptor&, bool shouldThrow);
    void performGetOwnPropertyNames(JSGlobalObject*, PropertyNameArrayBuilder&);
    void performGetOwnEnumerablePropertyNames(JSGlobalObject*, PropertyNameArrayBuilder&);
    bool performSetPrototype(JSGlobalObject*, JSValue prototype, bool shouldThrowIfCantSet);

    WriteBarrierStructureID m_handlerStructureID;
    WriteBarrierStructureID m_handlerPrototypeStructureID;
    std::array<ProxyHandlerOffset, numberOfCachedHandlerTrapsOffsets> m_handlerTrapsOffsetsCache { };
};

static_assert(ProxyObject::offsetOfHandlerTrapsOffsetsCache() == sizeof(ProxyObject::Base) + 2 * sizeof(WriteBarrierStructureID));
static_assert(roundUpToMultipleOf<sizeof(uint64_t)>(ProxyObject::offsetOfHandlerTrapsOffsetsCache() + ProxyObject::numberOfCachedHandlerTrapsOffsets) == sizeof(ProxyObject));

ALWAYS_INLINE bool ProxyObject::isHandlerTrapsCacheValid(JSObject* handler)
{
    if (handler->structureID() != m_handlerStructureID.value())
        return false;
    ASSERT(handler->structure()->hasMonoProto());
    return asObject(handler->getPrototypeDirect())->structureID() == m_handlerPrototypeStructureID.value();
}

template<typename... Traps>
ALWAYS_INLINE bool ProxyObject::isKnownToHaveNoHandlerTraps(Traps... traps)
{
    JSValue handlerValue = handler();
    if (handlerValue.isNull())
        return false;
    if (!isHandlerTrapsCacheValid(asObject(handlerValue)))
        return false;
    return ((m_handlerTrapsOffsetsCache[static_cast<uint8_t>(traps)].state() == ProxyHandlerOffset::State::HasNoTrap) && ...);
}

// Returns the target when calling this proxy is exactly calling its target; decided without running user code.
inline JSObject* ProxyObject::callTargetIfKnownToHaveNoApplyTrap()
{
    if (!isCallableProxy())
        return nullptr;
    if (isKnownToHaveNoHandlerTraps(HandlerTrap::Apply))
        return target();
#if ENABLE(AOT)
    if (JSValue handlerValue = handler(); handlerValue.isObject() && asObject(handlerValue)->type() == CompiledObjectType && isCachedTrapFieldEmpty(asObject(handlerValue), HandlerTrap::Apply))
        return target();
#endif
    return nullptr;
}

// When true, this proxy's [[GetOwnProperty]] and [[DefineOwnProperty]] are exactly those of its target.
inline bool ProxyObject::forwardsOwnPropertyDefinitionToTarget()
{
#if ENABLE(AOT)
    // A compiled object keeps what it has outside its fields in the object, not in its Structure, so the cache cannot say that such a
    // handler still has neither trap. AOT::RuntimeHooks::proxyDefinePropertyTarget() answers for it.
    if (JSValue handlerValue = handler(); handlerValue.isObject() && asObject(handlerValue)->type() == CompiledObjectType)
        return false;
#endif
    return isKnownToHaveNoHandlerTraps(HandlerTrap::GetOwnPropertyDescriptor, HandlerTrap::DefineProperty);
}

} // namespace JSC
