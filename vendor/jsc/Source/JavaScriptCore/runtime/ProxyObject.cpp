/*
 * Copyright (C) 2016-2021 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "ProxyObject.h"

#include "BuiltinNames.h"
#include "GetterSetter.h"
#include "JSCInlines.h"
#include "JSInternalFieldObjectImplInlines.h"
#include "ObjectConstructor.h"
#include "VMInlines.h"
#include <wtf/NoTailCalls.h>
#include <wtf/text/MakeString.h>

#include "AOTObject.h"
#include "AOTObjectModel.h"
#include "AOTPropertyCaches.h"
#include "AOTRuntimeReporter.h"
#include "AOTState.h"

// Note that we use NO_TAIL_CALLS() throughout this file because we rely on the machine stack
// growing larger for throwing OOM errors for when we have an effectively cyclic prototype chain.

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(ProxyObject);

const ClassInfo ProxyObject::s_info = { "ProxyObject"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(ProxyObject) };

static JSC_DECLARE_HOST_FUNCTION(performProxyCall);
static JSC_DECLARE_HOST_FUNCTION(performProxyConstruct);

// No trap sees a private name. One that passes through proxies is an ordinary property of the target that nothing lists; a proxy has no other private name.
enum class Dispatch : uint8_t { ToHandler, ToTarget, Ignore };

static ALWAYS_INLINE Dispatch dispatchFor(PropertyName propertyName)
{
    if (!propertyName.isPrivateName()) [[likely]]
        return Dispatch::ToHandler;
    return propertyName.passesThroughProxies() ? Dispatch::ToTarget : Dispatch::Ignore;
}

ProxyObject::ProxyObject(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

Structure* ProxyObject::structureForTarget(JSGlobalObject* globalObject, JSValue target)
{
    return target.isCallable() ? globalObject->callableProxyObjectStructure() : globalObject->proxyObjectStructure();
}

#if ENABLE(AOT)
static bool isExtensibleCompiledObjectWithConfigurablePropertiesOnly(JSObject* target);
#endif

void ProxyObject::finishCreation(VM& vm, JSGlobalObject* globalObject, JSValue target, JSValue handler)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    Base::finishCreation(vm);
    ASSERT(type() == ProxyObjectType);
    if (!target.isObject()) {
        throwTypeError(globalObject, scope, "A Proxy's 'target' should be an Object"_s);
        return;
    }
    if (!handler.isObject()) {
        throwTypeError(globalObject, scope, "A Proxy's 'handler' should be an Object"_s);
        return;
    }

    JSObject* targetAsObject = uncheckedDowncast<JSObject>(target);

    RELEASE_ASSERT(isCallableProxy() == targetAsObject->isCallable());
    if (isCallableProxy())
        RELEASE_ASSERT(structure()->typeInfo().implementsHasInstance());

    setPerCellBit(targetAsObject->isConstructor());

    internalField(Field::Target).set(vm, this, targetAsObject);
    internalField(Field::Handler).set(vm, this, handler);

#if ENABLE(AOT)
    // Notes it in the structure of the target, where compiled code looks for it.
    isExtensibleCompiledObjectWithConfigurablePropertiesOnly(targetAsObject);
#endif
}

// Returns null if there is no trap, and throws if it is not callable.
static JSObject* callableTrap(JSGlobalObject* globalObject, JSValue value, CallData& callData, const Identifier& ident)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (value.isUndefinedOrNull())
        return nullptr;

    callData = JSC::getCallDataInline(value);
    if (callData.type == CallData::Type::None) {
        if (ident == Identifiers::applyAtom() || ident == Identifiers::constructAtom())
            globalObject = CallFrame::globalObjectOfClosestCodeBlock(vm, vm.topCallFrame);
        throwTypeError(globalObject, scope, makeString('\'', String(ident.impl()), "' property of a Proxy's handler should be callable"_s).impl());
        return nullptr;
    }

    return asObject(value);
}

JSObject* ProxyObject::getHandlerTrap(JSGlobalObject* globalObject, JSObject* handler, CallData& callData, const Identifier& ident, HandlerTrap trap)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

#if ENABLE(AOT)
    if (handler->type() == CompiledObjectType) [[unlikely]]
        RELEASE_AND_RETURN(scope, getTrapOfCompiledHandler(globalObject, handler, callData, ident, trap));
#endif

    bool isCacheValid = isHandlerTrapsCacheValid(handler);
    if (isCacheValid) {
        ProxyHandlerOffset offset = m_handlerTrapsOffsetsCache[static_cast<uint8_t>(trap)];
        switch (offset.state()) {
        case ProxyHandlerOffset::State::HasCachedOffset:
            RELEASE_AND_RETURN(scope, callableTrap(globalObject, handler->getDirect(offset.offset()), callData, ident));
        case ProxyHandlerOffset::State::HasNoTrap:
            return nullptr;
        case ProxyHandlerOffset::State::NeedsFullLookup:
            break;
        }
    } else if (m_handlerStructureID)
        clearHandlerTrapsOffsetsCache();

    // isHandlerTrapsCacheValid treats a matching handler StructureID as proof that the prototype is
    // unchanged, which only holds for mono-proto: setPrototypeOf on a poly-proto object keeps its structure.
    JSValue handlerPrototype = handler->getPrototypeDirect();
    bool isHandlerPrototypeChainCacheable = handler->type() == FinalObjectType && handler->structure()->hasMonoProto() && !handler->structure()->isDictionary()
        && handlerPrototype.inherits<ObjectPrototype>() && !asObject(handlerPrototype)->structure()->isDictionary();

    PropertySlot slot(handler, PropertySlot::InternalMethodType::Get);
    bool hasProperty = handler->getPropertySlot(globalObject, ident, slot);
    RETURN_IF_EXCEPTION(scope, { });

    bool isSlotCacheable = slot.isUnset() || (slot.isCacheableValue() && slot.slotBase() == handler);
    if (isHandlerPrototypeChainCacheable && isSlotCacheable) {
        m_handlerTrapsOffsetsCache[static_cast<uint8_t>(trap)] = ProxyHandlerOffset(slot.cachedOffset());
        if (!isCacheValid) {
            m_handlerStructureID.set(vm, this, handler->structure());
            m_handlerPrototypeStructureID.set(vm, this, asObject(handlerPrototype)->structure());
        }
    }

    if (hasProperty) {
        JSValue trapValue = slot.getValue(globalObject, ident);
        RETURN_IF_EXCEPTION(scope, { });
        RELEASE_AND_RETURN(scope, callableTrap(globalObject, trapValue, callData, ident));
    }

    return nullptr;
}

#if ENABLE(AOT)
NEVER_INLINE JSObject* ProxyObject::getTrapOfCompiledHandler(JSGlobalObject* globalObject, JSObject* handler, CallData& callData, const Identifier& ident, HandlerTrap trap)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // The cache is valid only for an object whose properties are exactly its fields, each in its own slot.
    auto* compiledHandler = uncheckedDowncast<AOT::Object>(handler);
    bool mayUseCache = !compiledHandler->hasFlagsInOrderWord();
    bool isCacheValid = isHandlerTrapsCacheValid(handler) || (mayUseCache && tryCopyCachedTraps(vm, handler));
    if (isCacheValid) {
        ProxyHandlerOffset offset = mayUseCache ? m_handlerTrapsOffsetsCache[static_cast<uint8_t>(trap)] : ProxyHandlerOffset();
        switch (offset.state()) {
        case ProxyHandlerOffset::State::HasCachedOffset: {
            const AOT::FieldData& field = compiledHandler->layout().fields()[offset.fieldOfCompiledHandler()];
            if (compiledHandler->isInSlot(field))
                RELEASE_AND_RETURN(scope, callableTrap(globalObject, compiledHandler->read(field), callData, ident));
            if (offset.missedWithEmptyHandlerField())
                return nullptr;
            break;
        }
        case ProxyHandlerOffset::State::HasNoTrap:
            return nullptr;
        case ProxyHandlerOffset::State::NeedsFullLookup:
            break;
        }
    } else if (m_handlerStructureID)
        clearHandlerTrapsOffsetsCache();

    JSValue handlerPrototype = handler->getPrototypeDirect();
    PropertySlot slot(handler, PropertySlot::InternalMethodType::Get);
    bool hasProperty = handler->getPropertySlot(globalObject, ident, slot);
    RETURN_IF_EXCEPTION(scope, { });

    if (mayUseCache && handlerPrototype.inherits<ObjectPrototype>() && !asObject(handlerPrototype)->structure()->isDictionary()) {
        const AOT::FieldData* field = compiledHandler->fieldNamed(compiledHandler->state(), ident);
        ProxyHandlerOffset offset;
        if (!field && slot.isUnset())
            offset = ProxyHandlerOffset(invalidOffset);
        else if (field && !field->isAccessor() && compiledHandler->isInSlot(*field))
            offset = ProxyHandlerOffset::forFieldOfCompiledHandler(compiledHandler->indexOf(*field), false);
        else if (field && !field->isAccessor() && slot.isUnset())
            offset = ProxyHandlerOffset::forFieldOfCompiledHandler(compiledHandler->indexOf(*field), true);
        if (offset.state() != ProxyHandlerOffset::State::NeedsFullLookup) {
            m_handlerTrapsOffsetsCache[static_cast<uint8_t>(trap)] = offset;
            if (!isCacheValid) {
                m_handlerStructureID.set(vm, this, handler->structure());
                m_handlerPrototypeStructureID.set(vm, this, asObject(handlerPrototype)->structure());
            }
            cacheTrapForStructure(handler, trap);
        }
    }

    if (hasProperty) {
        JSValue trapValue = slot.getValue(globalObject, ident);
        RETURN_IF_EXCEPTION(scope, { });
        RELEASE_AND_RETURN(scope, callableTrap(globalObject, trapValue, callData, ident));
    }

    return nullptr;
}

// Handlers with the same Structure keep their traps in the same fields and have the same prototype, so they share what was found. Each collection clears it.
bool ProxyObject::tryCopyCachedTraps(VM& vm, JSObject* handler)
{
    static_assert(sizeof(m_handlerTrapsOffsetsCache) == sizeof(AOT::ProxyHandlerTraps::offsets));
    const AOT::ProxyHandlerTraps& found = uncheckedDowncast<AOT::Object>(handler)->state().propertyCaches->proxyHandlerTraps(handler->structureID());
    if (found.handlerStructureID != handler->structureID().bits())
        return false;
    JSValue prototype = handler->getPrototypeDirect();
    if (!prototype.isObject() || found.prototypeStructureID != asObject(prototype)->structureID().bits())
        return false;
    m_handlerTrapsOffsetsCache = std::bit_cast<decltype(m_handlerTrapsOffsetsCache)>(found.offsets);
    m_handlerStructureID.set(vm, this, handler->structure());
    m_handlerPrototypeStructureID.set(vm, this, asObject(prototype)->structure());
    AOT::countEvent(vm, AOT::RuntimeCounterID::ProxyHandlerTrapsCopied);
    return true;
}

void ProxyObject::cacheTrapForStructure(JSObject* handler, HandlerTrap trap)
{
    AOT::ProxyHandlerTraps& found = uncheckedDowncast<AOT::Object>(handler)->state().propertyCaches->proxyHandlerTraps(handler->structureID());
    auto offsets = std::bit_cast<decltype(found.offsets)>(m_handlerTrapsOffsetsCache);
    uint32_t prototypeStructureID = asObject(handler->getPrototypeDirect())->structureID().bits();
    if (found.handlerStructureID == handler->structureID().bits() && found.prototypeStructureID == prototypeStructureID)
        found.offsets[static_cast<uint8_t>(trap)] = offsets[static_cast<uint8_t>(trap)];
    else
        found = { handler->structureID().bits(), prototypeStructureID, offsets };
}

bool ProxyObject::isCachedTrapFieldEmpty(JSObject* handler, HandlerTrap trap)
{
    if (handler->type() != CompiledObjectType || !isHandlerTrapsCacheValid(handler))
        return false;
    ProxyHandlerOffset cached = m_handlerTrapsOffsetsCache[static_cast<uint8_t>(trap)];
    if (cached.state() != ProxyHandlerOffset::State::HasCachedOffset || !cached.missedWithEmptyHandlerField())
        return false;
    AOT::Object* compiledHandler = uncheckedDowncast<AOT::Object>(handler);
    return !compiledHandler->hasFlagsInOrderWord() && !compiledHandler->isInSlot(compiledHandler->layout().fields()[cached.fieldOfCompiledHandler()]);
}
#endif

void ProxyObject::clearHandlerTrapsOffsetsCache()
{
    m_handlerTrapsOffsetsCache.fill(ProxyHandlerOffset());
}

static const ASCIILiteral s_proxyAlreadyRevokedErrorMessage { "Proxy has already been revoked. No more operations are allowed to be performed on it"_s };

#if ENABLE(AOT)
// Compiled objects of a layout share one Structure, so changes to one object are recorded in the object.
static bool isExtensibleCompiledObjectWithConfigurablePropertiesOnly(JSObject* target)
{
    constexpr size_t maxFieldsLookedAt = 32;
    if (target->type() != CompiledObjectType)
        return false;
    auto* object = uncheckedDowncast<AOT::Object>(target);
    std::span<const AOT::FieldData> fields = object->layout().fields();
    if (object->hasFlagsInOrderWord() || fields.size() > maxFieldsLookedAt)
        return false;
    auto* structure = uncheckedDowncast<AOT::CompiledStructure>(target->structure());
    if (structure->hasOnlyConfigurableFields())
        return true;
    bool hasFieldThatBinds = std::ranges::any_of(fields, [](const AOT::FieldData& field) {
        return field.attributes() & PropertyAttribute::DontDelete;
    });
    if (!hasFieldThatBinds)
        structure->setHasOnlyConfigurableFields();
    return !hasFieldThatBinds;
}
#endif

// Only a property of the target that is not configurable binds what the trap may answer.
static ALWAYS_INLINE bool mayBindGetTrapResult(JSObject* target)
{
    if (!target->structure()->hasNonConfigurableReadOnlyOrGetterSetterProperties())
        return false;
#if ENABLE(AOT)
    if (isExtensibleCompiledObjectWithConfigurablePropertiesOnly(target))
        return false;
#endif
    return true;
}

// Only a target that is closed, or has a property that is not configurable, binds what the other traps may answer.
static ALWAYS_INLINE bool isClosedOrHasFixedProperties(JSObject* target)
{
    if (!target->structure()->isNonExtensibleOrHasNonConfigurableProperties())
        return false;
#if ENABLE(AOT)
    if (isExtensibleCompiledObjectWithConfigurablePropertiesOnly(target))
        return false;
#endif
    return true;
}

static JSValue performProxyGet(JSGlobalObject* globalObject, ProxyObject* proxyObject, JSValue receiver, PropertyName propertyName)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return { };
    }

    JSObject* target = proxyObject->target();

    auto performDefaultGet = [&] {
        scope.release();
        PropertySlot slot(receiver, PropertySlot::InternalMethodType::Get);
        bool hasProperty = target->getPropertySlot(globalObject, propertyName, slot);
        EXCEPTION_ASSERT(!scope.exception() || !hasProperty);
        if (hasProperty)
            RELEASE_AND_RETURN(scope, slot.getValue(globalObject, propertyName));

        return jsUndefined();
    };

    Dispatch dispatch = dispatchFor(propertyName);
    if (dispatch == Dispatch::Ignore)
        return jsUndefined();

    JSValue handlerValue = proxyObject->handler();
    if (handlerValue.isNull())
        return throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);

    if (dispatch == Dispatch::ToTarget)
        return performDefaultGet();

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* getHandler = proxyObject->getHandlerTrap(globalObject, handler, callData, Identifiers::getAtom(), ProxyObject::HandlerTrap::Get);
    RETURN_IF_EXCEPTION(scope, { });
    if (!getHandler)
        return performDefaultGet();

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(identifierToSafePublicJSValue(vm, Identifier::fromUid(vm, propertyName.uid()))),
        JSValue::encode(receiver.toThis(globalObject, ECMAMode::strict())),
    });
    JSValue trapResult = call(globalObject, getHandler, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, { });

    if (mayBindGetTrapResult(target)) {
        ProxyObject::validateGetTrapResult(globalObject, trapResult, target, propertyName);
        RETURN_IF_EXCEPTION(scope, { });
    }

    return trapResult;
}

void ProxyObject::validateGetTrapResult(JSGlobalObject* globalObject, JSValue trapResult, JSObject* target, PropertyName propertyName)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    PropertyDescriptor descriptor;
    bool hasProperty = target->getOwnPropertyDescriptor(globalObject, propertyName, descriptor);
    RETURN_IF_EXCEPTION(scope, void());
    if (hasProperty && !descriptor.configurable()) {
        if (descriptor.isDataDescriptor() && !descriptor.writable()) {
            bool isSame = sameValue(globalObject, descriptor.value(), trapResult);
            RETURN_IF_EXCEPTION(scope, void());
            if (!isSame) {
                throwTypeError(globalObject, scope, "Proxy handler's 'get' result of a non-configurable and non-writable property should be the same value as the target's property"_s);
                return;
            }
        } else if (descriptor.isAccessorDescriptor() && descriptor.getter().isUndefined()) {
            if (!trapResult.isUndefined()) {
                throwTypeError(globalObject, scope, "Proxy handler's 'get' result of a non-configurable accessor property without a getter should be undefined"_s);
                return;
            }
        }
    }
}

#if ENABLE(AOT)
void ProxyObject::validateGetTrapResultWhereBound(JSGlobalObject* globalObject, JSValue trapResult, JSObject* target, JSValue key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!mayBindGetTrapResult(target))
        return;
    Identifier name = key.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, void());
    RELEASE_AND_RETURN(scope, validateGetTrapResult(globalObject, trapResult, target, name));
}

JSValue ProxyObject::getWithTrap(JSGlobalObject* globalObject, JSObject* target, JSObject* handler, JSValue trap, JSValue key, JSValue receiver)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (trap.isUndefinedOrNull()) {
        Identifier name = key.toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        PropertySlot slot(receiver, PropertySlot::InternalMethodType::Get);
        bool hasProperty = target->getPropertySlot(globalObject, name, slot);
        EXCEPTION_ASSERT(!scope.exception() || !hasProperty);
        if (hasProperty)
            RELEASE_AND_RETURN(scope, slot.getValue(globalObject, name));
        return jsUndefined();
    }
    CallData callData = JSC::getCallDataInline(trap);
    if (callData.type == CallData::Type::None)
        return throwTypeError(globalObject, scope, "'get' property of a Proxy's handler should be callable"_s);
    auto arguments = WTF::toArray<EncodedJSValue>({ JSValue::encode(target), JSValue::encode(key), JSValue::encode(receiver) });
    JSValue trapResult = call(globalObject, trap, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, { });
    validateGetTrapResultWhereBound(globalObject, trapResult, target, key);
    RETURN_IF_EXCEPTION(scope, { });
    return trapResult;
}

bool ProxyObject::finishHas(JSGlobalObject* globalObject, JSValue trapResult, JSObject* target, JSValue key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    if (trapResultAsBool)
        return true;
    if (isClosedOrHasFixedProperties(target)) {
        Identifier name = key.toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        validateNegativeHasTrapResult(globalObject, target, name);
        RETURN_IF_EXCEPTION(scope, false);
    }
    return false;
}

bool ProxyObject::hasWithTrap(JSGlobalObject* globalObject, JSObject* target, JSObject* handler, JSValue trap, JSValue key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (trap.isUndefinedOrNull()) {
        Identifier name = key.toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        RELEASE_AND_RETURN(scope, target->hasProperty(globalObject, name));
    }
    CallData callData = JSC::getCallDataInline(trap);
    if (callData.type == CallData::Type::None) {
        throwTypeError(globalObject, scope, "'has' property of a Proxy's handler should be callable"_s);
        return false;
    }
    auto arguments = WTF::toArray<EncodedJSValue>({ JSValue::encode(target), JSValue::encode(key) });
    JSValue trapResult = call(globalObject, trap, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);
    RELEASE_AND_RETURN(scope, finishHas(globalObject, trapResult, target, key));
}

void ProxyObject::finishSet(JSGlobalObject* globalObject, JSValue trapResult, JSObject* target, JSValue key, JSValue putValue, bool shouldThrow)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, void());
    if (trapResultAsBool && !mayBindGetTrapResult(target))
        return;
    Identifier name = key.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, void());
    if (!trapResultAsBool) {
        if (shouldThrow)
            throwTypeError(globalObject, scope, makeString("Proxy object's 'set' trap returned falsy value for property '"_s, StringView(name.impl()), '\'').impl());
        return;
    }
    RELEASE_AND_RETURN(scope, validatePositiveSetTrapResult(globalObject, target, name, putValue));
}

void ProxyObject::setWithTrap(JSGlobalObject* globalObject, JSObject* target, JSObject* handler, JSValue trap, JSValue key, JSValue putValue, JSValue receiver, bool shouldThrow)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (trap.isUndefinedOrNull()) {
        Identifier name = key.toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        PutPropertySlot slot(receiver, shouldThrow);
        slot.disableCaching();
        slot.setIsTaintedByOpaqueObject();
        scope.release();
        target->methodTable()->put(target, globalObject, name, putValue, slot);
        return;
    }
    CallData callData = JSC::getCallDataInline(trap);
    if (callData.type == CallData::Type::None) {
        throwTypeError(globalObject, scope, "'set' property of a Proxy's handler should be callable"_s);
        return;
    }
    auto arguments = WTF::toArray<EncodedJSValue>({ JSValue::encode(target), JSValue::encode(key), JSValue::encode(putValue), JSValue::encode(receiver) });
    JSValue trapResult = call(globalObject, trap, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, void());
    RELEASE_AND_RETURN(scope, finishSet(globalObject, trapResult, target, key, putValue, shouldThrow));
}
#endif

bool ProxyObject::performGet(JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue result = performProxyGet(globalObject, this, slot.thisValue(), propertyName);
    RETURN_IF_EXCEPTION(scope, false);
    unsigned ignoredAttributes = 0;
    slot.setValue(this, ignoredAttributes, result);
    return true;
}

// https://tc39.es/ecma262/#sec-completepropertydescriptor
static void completePropertyDescriptor(PropertyDescriptor& desc)
{
    if (desc.isAccessorDescriptor()) {
        if (!desc.getter())
            desc.setGetter(jsUndefined());
        if (!desc.setter())
            desc.setSetter(jsUndefined());
    } else {
        if (!desc.value())
            desc.setValue(jsUndefined());
        if (!desc.writablePresent())
            desc.setWritable(false);
    }
    if (!desc.enumerablePresent())
        desc.setEnumerable(false);
    if (!desc.configurablePresent())
        desc.setConfigurable(false);
}

bool ProxyObject::performInternalMethodGetOwnProperty(JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }
    JSObject* target = this->target();

    auto performDefaultGetOwnProperty = [&] {
        return target->methodTable()->getOwnPropertySlot(target, globalObject, propertyName, slot);
    };

    Dispatch dispatch = dispatchFor(propertyName);
    if (dispatch == Dispatch::Ignore)
        return false;

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    if (dispatch == Dispatch::ToTarget)
        RELEASE_AND_RETURN(scope, performDefaultGetOwnProperty());

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* getOwnPropertyDescriptorMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::getOwnPropertyDescriptorAtom(), HandlerTrap::GetOwnPropertyDescriptor);
    RETURN_IF_EXCEPTION(scope, false);
    if (!getOwnPropertyDescriptorMethod)
        RELEASE_AND_RETURN(scope, performDefaultGetOwnProperty());

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(identifierToSafePublicJSValue(vm, Identifier::fromUid(vm, propertyName.uid()))),
    });
    JSValue trapResult = call(globalObject, getOwnPropertyDescriptorMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    RELEASE_AND_RETURN(scope, finishGetOwnProperty(globalObject, this, target, propertyName, trapResult, slot));
}

bool ProxyObject::finishGetOwnProperty(JSGlobalObject* globalObject, JSObject* slotBase, JSObject* target, PropertyName propertyName, JSValue trapResult, PropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (trapResult.isUndefined() && !isClosedOrHasFixedProperties(target))
        return false;

    if (!trapResult.isUndefined() && !trapResult.isObject()) {
        throwTypeError(globalObject, scope, "result of 'getOwnPropertyDescriptor' call should either be an Object or undefined"_s);
        return false;
    }

    PropertyDescriptor targetPropertyDescriptor;
    bool isTargetPropertyDescriptorDefined = target->getOwnPropertyDescriptor(globalObject, propertyName, targetPropertyDescriptor);
    RETURN_IF_EXCEPTION(scope, false);

    if (trapResult.isUndefined()) {
        if (!isTargetPropertyDescriptorDefined)
            return false;
        if (!targetPropertyDescriptor.configurable()) {
            throwTypeError(globalObject, scope, "When the result of 'getOwnPropertyDescriptor' is undefined the target must be configurable"_s);
            return false;
        }
        bool isExtensible = target->isExtensible(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        if (!isExtensible) {
            throwTypeError(globalObject, scope, "When 'getOwnPropertyDescriptor' returns undefined, the 'target' of a Proxy should be extensible"_s);
            return false;
        }

        return false;
    }

    bool isExtensible = target->isExtensible(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    PropertyDescriptor trapResultAsDescriptor;
    toPropertyDescriptor(globalObject, trapResult, trapResultAsDescriptor);
    RETURN_IF_EXCEPTION(scope, false);
    completePropertyDescriptor(trapResultAsDescriptor);
    bool throwException = false;
    bool valid = validateAndApplyPropertyDescriptor(globalObject, nullptr, propertyName, isExtensible,
        trapResultAsDescriptor, isTargetPropertyDescriptorDefined, targetPropertyDescriptor, throwException);
    RETURN_IF_EXCEPTION(scope, false);
    if (!valid) {
        throwTypeError(globalObject, scope, "Result from 'getOwnPropertyDescriptor' fails the IsCompatiblePropertyDescriptor test"_s);
        return false;
    }

    if (!trapResultAsDescriptor.configurable()) {
        if (!isTargetPropertyDescriptorDefined || targetPropertyDescriptor.configurable()) {
            throwTypeError(globalObject, scope, "Result from 'getOwnPropertyDescriptor' can't be non-configurable when the 'target' doesn't have it as an own property or if it is a configurable own property on 'target'"_s);
            return false;
        }
        if (trapResultAsDescriptor.writablePresent() && !trapResultAsDescriptor.writable() && targetPropertyDescriptor.writable()) {
            throwTypeError(globalObject, scope, "Result from 'getOwnPropertyDescriptor' can't be non-configurable and non-writable when the target's property is writable"_s);
            return false;
        }
    }

    if (trapResultAsDescriptor.isAccessorDescriptor()) {
        GetterSetter* getterSetter = trapResultAsDescriptor.slowGetterSetter(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        slot.setGetterSlot(slotBase, trapResultAsDescriptor.attributes(), getterSetter);
    } else if (trapResultAsDescriptor.isDataDescriptor() && !trapResultAsDescriptor.value().isEmpty())
        slot.setValue(slotBase, trapResultAsDescriptor.attributes(), trapResultAsDescriptor.value());
    else
        slot.setValue(slotBase, trapResultAsDescriptor.attributes(), jsUndefined()); // We use undefined because it's the default value in object properties.

    return true;
}

#if ENABLE(AOT)
bool ProxyObject::hasOwnByAnswerOfTrap(JSGlobalObject* globalObject, JSObject* target, JSValue key, JSValue trapResult)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Identifier name = key.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    PropertySlot slot(target, PropertySlot::InternalMethodType::GetOwnProperty);
    RELEASE_AND_RETURN(scope, finishGetOwnProperty(globalObject, target, target, name, trapResult, slot));
}
#endif

bool ProxyObject::performHasProperty(JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }
    JSObject* target = this->target();
    slot.setValue(this, static_cast<unsigned>(PropertyAttribute::None), jsUndefined()); // Nobody should rely on our value, but be safe and protect against any bad actors reading our value.

    auto performDefaultHasProperty = [&] {
        return target->getPropertySlot(globalObject, propertyName, slot);
    };

    Dispatch dispatch = dispatchFor(propertyName);
    if (dispatch == Dispatch::Ignore)
        return false;

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    if (dispatch == Dispatch::ToTarget)
        RELEASE_AND_RETURN(scope, performDefaultHasProperty());

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* hasMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::hasAtom(), HandlerTrap::Has);
    RETURN_IF_EXCEPTION(scope, false);
    if (!hasMethod)
        RELEASE_AND_RETURN(scope, performDefaultHasProperty());

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(identifierToSafePublicJSValue(vm, Identifier::fromUid(vm, propertyName.uid()))),
    });
    JSValue trapResult = call(globalObject, hasMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    if (trapResultAsBool)
        return true;

    if (isClosedOrHasFixedProperties(target)) {
        validateNegativeHasTrapResult(globalObject, target, propertyName);
        RETURN_IF_EXCEPTION(scope, false);
    }

    return false;
}

void ProxyObject::validateNegativeHasTrapResult(JSGlobalObject* globalObject, JSObject* target, PropertyName propertyName)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    PropertyDescriptor descriptor;
    bool isPropertyDescriptorDefined = target->getOwnPropertyDescriptor(globalObject, propertyName, descriptor); 
    RETURN_IF_EXCEPTION(scope, void());
    if (isPropertyDescriptorDefined) {
        if (!descriptor.configurable()) {
            throwTypeError(globalObject, scope, "Proxy 'has' must return 'true' for non-configurable properties"_s);
            return;
        }
        bool isExtensible = target->isExtensible(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        if (!isExtensible) {
            throwTypeError(globalObject, scope, "Proxy 'has' must return 'true' for a non-extensible 'target' object with a configurable property"_s);
            return;
        }
    }
}

bool ProxyObject::getOwnPropertySlotCommon(JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    slot.disableCaching();
    slot.setIsTaintedByOpaqueObject();

    if (slot.isVMInquiry()) {
        slot.setValue(this, static_cast<unsigned>(JSC::PropertyAttribute::None), jsUndefined());
        return false;
    }

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }
    switch (slot.internalMethodType()) {
    case PropertySlot::InternalMethodType::Get:
        RELEASE_AND_RETURN(scope, performGet(globalObject, propertyName, slot));
    case PropertySlot::InternalMethodType::GetOwnProperty:
        RELEASE_AND_RETURN(scope, performInternalMethodGetOwnProperty(globalObject, propertyName, slot));
    case PropertySlot::InternalMethodType::HasProperty:
        RELEASE_AND_RETURN(scope, performHasProperty(globalObject, propertyName, slot));
    default:
        return false;
    }

    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

bool ProxyObject::getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(object);
    return thisObject->getOwnPropertySlotCommon(globalObject, propertyName, slot);
}

bool ProxyObject::getOwnPropertySlotByIndex(JSObject* object, JSGlobalObject* globalObject, unsigned propertyName, PropertySlot& slot)
{
    VM& vm = globalObject->vm();
    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(object);
    Identifier ident = Identifier::from(vm, propertyName);
    return thisObject->getOwnPropertySlotCommon(globalObject, ident.impl(), slot);
}

template <typename PerformDefaultPutFunction>
bool ProxyObject::performPut(JSGlobalObject* globalObject, JSValue putValue, JSValue thisValue, PropertyName propertyName, PerformDefaultPutFunction performDefaultPut, bool shouldThrow)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }

    Dispatch dispatch = dispatchFor(propertyName);
    if (dispatch == Dispatch::Ignore)
        return false;

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    JSObject* target = this->target();
    if (dispatch == Dispatch::ToTarget) {
        PutPropertySlot slot(thisValue == JSValue(this) ? JSValue(target) : thisValue, shouldThrow);
        RELEASE_AND_RETURN(scope, target->methodTable()->put(target, globalObject, propertyName, putValue, slot));
    }

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* setMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::setAtom(), HandlerTrap::Set);
    RETURN_IF_EXCEPTION(scope, false);
    if (!setMethod)
        RELEASE_AND_RETURN(scope, performDefaultPut());

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(identifierToSafePublicJSValue(vm, Identifier::fromUid(vm, propertyName.uid()))),
        JSValue::encode(putValue),
        JSValue::encode(thisValue.toThis(globalObject, ECMAMode::strict())),
    });
    JSValue trapResult = call(globalObject, setMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    if (!trapResultAsBool) {
        if (shouldThrow)
            throwTypeError(globalObject, scope, makeString("Proxy object's 'set' trap returned falsy value for property '"_s, StringView(propertyName.uid()), '\'').impl());
        return false;
    }

    if (mayBindGetTrapResult(target)) {
        validatePositiveSetTrapResult(globalObject, target, propertyName, putValue);
        RETURN_IF_EXCEPTION(scope, false);
    }

    return true;
}

void ProxyObject::validatePositiveSetTrapResult(JSGlobalObject* globalObject, JSObject* target, PropertyName propertyName, JSValue putValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    PropertyDescriptor descriptor;
    bool hasProperty = target->getOwnPropertyDescriptor(globalObject, propertyName, descriptor);
    EXCEPTION_ASSERT(!scope.exception() || !hasProperty);
    if (hasProperty && !descriptor.configurable()) {
        if (descriptor.isDataDescriptor() && !descriptor.writable()) {
            bool isSame = sameValue(globalObject, descriptor.value(), putValue);
            RETURN_IF_EXCEPTION(scope, void());
            if (!isSame) {
                throwTypeError(globalObject, scope, "Proxy handler's 'set' on a non-configurable and non-writable property on 'target' should either return false or be the same value already on the 'target'"_s);
                return;
            }
        } else if (descriptor.isAccessorDescriptor() && descriptor.setter().isUndefined()) {
            throwTypeError(globalObject, scope, "Proxy handler's 'set' method on a non-configurable accessor property without a setter should return false"_s);
            return;
        }
    }
}

static NEVER_INLINE bool askHasBeforeSloppyGlobalWrite(JSGlobalObject* globalObject, ProxyObject* object, PropertyName propertyName, PutPropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    slot.setContext(PutPropertySlot::UnknownContext);
    object->hasProperty(globalObject, propertyName);
    RETURN_IF_EXCEPTION(scope, false);
    return true;
}

bool ProxyObject::put(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value, PutPropertySlot& slot)
{
    slot.disableCaching();
    slot.setIsTaintedByOpaqueObject();

    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(cell);
    if (slot.context() == PutPropertySlot::SloppyGlobalName) [[unlikely]] {
        if (!askHasBeforeSloppyGlobalWrite(globalObject, thisObject, propertyName, slot))
            return false;
    }
    auto performDefaultPut = [&] () {
        JSObject* target = thisObject->target();
        return target->methodTable()->put(target, globalObject, propertyName, value, slot);
    };
    return thisObject->performPut(globalObject, value, slot.thisValue(), propertyName, performDefaultPut, slot.isStrictMode());
}

bool ProxyObject::putByIndexCommon(JSGlobalObject* globalObject, JSValue thisValue, unsigned propertyName, JSValue putValue, bool shouldThrow)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Identifier ident = Identifier::from(vm, propertyName);
    RETURN_IF_EXCEPTION(scope, false);
    auto performDefaultPut = [&] () {
        JSObject* target = this->target();
        bool isStrictMode = shouldThrow;
        PutPropertySlot slot(thisValue, isStrictMode); // We must preserve the "this" target of the putByIndex.
        return target->methodTable()->put(target, globalObject, ident.impl(), putValue, slot);
    };
    RELEASE_AND_RETURN(scope, performPut(globalObject, putValue, thisValue, ident.impl(), performDefaultPut, shouldThrow));
}

bool ProxyObject::putByIndex(JSCell* cell, JSGlobalObject* globalObject, unsigned propertyName, JSValue value, bool shouldThrow)
{
    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(cell);
    return thisObject->putByIndexCommon(globalObject, thisObject, propertyName, value, shouldThrow);
}

JSC_DEFINE_HOST_FUNCTION(performProxyCall, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return encodedJSValue();
    }
    ProxyObject* proxy = uncheckedDowncast<ProxyObject>(callFrame->jsCallee());
    JSValue handlerValue = proxy->handler();
    if (handlerValue.isNull())
        return throwVMTypeError(CallFrame::globalObjectOfClosestCodeBlock(vm, callFrame), scope, s_proxyAlreadyRevokedErrorMessage);

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* applyMethod = proxy->getHandlerTrap(globalObject, handler, callData, Identifiers::applyAtom(), ProxyObject::HandlerTrap::Apply);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    JSObject* target = proxy->target();
    if (!applyMethod) {
        auto callData = JSC::getCallDataInline(target);
        RELEASE_ASSERT(callData.type != CallData::Type::None);
        RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, target, callData, callFrame->thisValue(), ArgList(callFrame))));
    }

    JSArray* argArray = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), ArgList(callFrame));
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(callFrame->thisValue().toThis(globalObject, ECMAMode::strict())),
        JSValue::encode(argArray),
    });
    RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, applyMethod, callData, handler, ArgList { arguments.data(), arguments.size() })));
}

CallData ProxyObject::getCallData(JSCell* cell)
{
    CallData callData;
    ProxyObject* proxy = uncheckedDowncast<ProxyObject>(cell);
    if (proxy->isCallableProxy()) {
        callData.type = CallData::Type::Native;
        callData.native.function = performProxyCall;
        callData.native.isBoundFunction = false;
        callData.native.isWasm = false;
    }
    return callData;
}

JSC_DEFINE_HOST_FUNCTION(performProxyConstruct, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return encodedJSValue();
    }
    ProxyObject* proxy = uncheckedDowncast<ProxyObject>(callFrame->jsCallee());
    JSValue handlerValue = proxy->handler();
    if (handlerValue.isNull())
        // Proxies, unlike other spec provided callable/constructable objects,
        // don't switch the realm when called/constructed
        // see: https://tc39.es/ecma262/#sec-proxy-object-internal-methods-and-internal-slots-construct-argumentslist-newtarget
        return throwVMTypeError(CallFrame::globalObjectOfClosestCodeBlock(vm, callFrame), scope, s_proxyAlreadyRevokedErrorMessage);

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* constructMethod = proxy->getHandlerTrap(globalObject, handler, callData, Identifiers::constructAtom(), ProxyObject::HandlerTrap::Construct);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    JSObject* target = proxy->target();
    if (!constructMethod) {
        auto constructData = JSC::getConstructDataInline(target);
        RELEASE_ASSERT(constructData.type != CallData::Type::None);
        RELEASE_AND_RETURN(scope, JSValue::encode(constructAllowingPrimitiveResult(globalObject, target, constructData, ArgList(callFrame), callFrame->newTarget())));
    }

    JSArray* argArray = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), ArgList(callFrame));
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(argArray),
        JSValue::encode(callFrame->newTarget()),
    });
    JSValue result = call(globalObject, constructMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (!result.isObject())
        // Proxies, unlike other spec provided callable/constructable objects,
        // don't switch the realm when called/constructed
        // see: https://tc39.es/ecma262/#sec-proxy-object-internal-methods-and-internal-slots-construct-argumentslist-newtarget
        return throwVMTypeError(CallFrame::globalObjectOfClosestCodeBlock(vm, callFrame), scope, "Result from Proxy handler's 'construct' method should be an object"_s);
    return JSValue::encode(result);
}

CallData ProxyObject::getConstructData(JSCell* cell)
{
    CallData constructData;
    ProxyObject* proxy = uncheckedDowncast<ProxyObject>(cell);
    if (proxy->isConstructibleProxy()) {
        constructData.type = CallData::Type::Native;
        constructData.native.function = performProxyConstruct;
        constructData.native.isBoundFunction = false;
        constructData.native.isWasm = false;
    }
    return constructData;
}

template <typename DefaultDeleteFunction>
bool ProxyObject::performDelete(JSGlobalObject* globalObject, PropertyName propertyName, DefaultDeleteFunction performDefaultDelete)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }

    Dispatch dispatch = dispatchFor(propertyName);
    if (dispatch == Dispatch::Ignore)
        return false;

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    if (dispatch == Dispatch::ToTarget)
        RELEASE_AND_RETURN(scope, performDefaultDelete());

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* deletePropertyMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::deletePropertyAtom(), HandlerTrap::DeleteProperty);
    RETURN_IF_EXCEPTION(scope, false);
    JSObject* target = this->target();
    if (!deletePropertyMethod)
        RELEASE_AND_RETURN(scope, performDefaultDelete());

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(identifierToSafePublicJSValue(vm, Identifier::fromUid(vm, propertyName.uid()))),
    });
    JSValue trapResult = call(globalObject, deletePropertyMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    if (!trapResultAsBool)
        return false;

    if (!isClosedOrHasFixedProperties(target))
        return true;

    validatePositiveDeleteTrapResult(globalObject, target, propertyName);
    RETURN_IF_EXCEPTION(scope, false);

    return true;
}

void ProxyObject::validatePositiveDeleteTrapResult(JSGlobalObject* globalObject, JSObject* target, PropertyName propertyName)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    PropertyDescriptor descriptor;
    bool result = target->getOwnPropertyDescriptor(globalObject, propertyName, descriptor);
    EXCEPTION_ASSERT(!scope.exception() || !result);
    if (result) {
        if (!descriptor.configurable()) {
            throwTypeError(globalObject, scope, "Proxy handler's 'deleteProperty' method should return false when the target's property is not configurable"_s);
            return;
        }
        bool targetIsExtensible = target->isExtensible(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        if (!targetIsExtensible) {
            throwTypeError(globalObject, scope, "Proxy handler's 'deleteProperty' method should return false when the target has property and is not extensible"_s);
            return;
        }
    }
}

#if ENABLE(AOT)
void ProxyObject::finishDelete(JSGlobalObject* globalObject, JSObject* target, JSValue key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!isClosedOrHasFixedProperties(target))
        return;
    Identifier name = key.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, void());
    RELEASE_AND_RETURN(scope, validatePositiveDeleteTrapResult(globalObject, target, name));
}
#endif

bool ProxyObject::deleteProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, DeletePropertySlot& slot)
{
    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(cell);
    auto performDefaultDelete = [&] () -> bool {
        JSObject* target = thisObject->target();
        return target->methodTable()->deleteProperty(target, globalObject, propertyName, slot);
    };
    return thisObject->performDelete(globalObject, propertyName, performDefaultDelete);
}

bool ProxyObject::deletePropertyByIndex(JSCell* cell, JSGlobalObject* globalObject, unsigned propertyName)
{
    VM& vm = globalObject->vm();
    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(cell);
    Identifier ident = Identifier::from(vm, propertyName);
    auto performDefaultDelete = [&] () -> bool {
        JSObject* target = thisObject->target();
        return target->methodTable()->deletePropertyByIndex(target, globalObject, propertyName);
    };
    return thisObject->performDelete(globalObject, ident.impl(), performDefaultDelete);
}

bool ProxyObject::performPreventExtensions(JSGlobalObject* globalObject)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* preventExtensionsMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::preventExtensionsAtom(), HandlerTrap::PreventExtensions);
    RETURN_IF_EXCEPTION(scope, false);
    JSObject* target = this->target();
    if (!preventExtensionsMethod)
        RELEASE_AND_RETURN(scope, target->methodTable()->preventExtensions(target, globalObject));

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
    });
    JSValue trapResult = call(globalObject, preventExtensionsMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    if (trapResultAsBool) {
        bool targetIsExtensible = target->isExtensible(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        if (targetIsExtensible) {
            throwTypeError(globalObject, scope, "Proxy's 'preventExtensions' trap returned true even though its target is extensible. It should have returned false"_s);
            return false;
        }
    }

    return trapResultAsBool;
}

bool ProxyObject::preventExtensions(JSObject* object, JSGlobalObject* globalObject)
{
    return uncheckedDowncast<ProxyObject>(object)->performPreventExtensions(globalObject);
}

bool ProxyObject::performIsExtensible(JSGlobalObject* globalObject)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* isExtensibleMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::isExtensibleAtom(), HandlerTrap::IsExtensible);
    RETURN_IF_EXCEPTION(scope, false);

    JSObject* target = this->target();
    if (!isExtensibleMethod)
        RELEASE_AND_RETURN(scope, target->isExtensible(globalObject));

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
    });
    JSValue trapResult = call(globalObject, isExtensibleMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    bool isTargetExtensible = target->isExtensible(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    if (trapResultAsBool != isTargetExtensible) {
        if (isTargetExtensible) {
            ASSERT(!trapResultAsBool);
            throwTypeError(globalObject, scope, "Proxy object's 'isExtensible' trap returned false when the target is extensible. It should have returned true"_s);
        } else {
            ASSERT(!isTargetExtensible);
            ASSERT(trapResultAsBool);
            throwTypeError(globalObject, scope, "Proxy object's 'isExtensible' trap returned true when the target is non-extensible. It should have returned false"_s);
        }
    }
    
    return trapResultAsBool;
}

bool ProxyObject::isExtensible(JSObject* object, JSGlobalObject* globalObject)
{
    return uncheckedDowncast<ProxyObject>(object)->performIsExtensible(globalObject);
}

bool ProxyObject::performDefineOwnProperty(JSGlobalObject* globalObject, PropertyName propertyName, const PropertyDescriptor& descriptor, bool shouldThrow)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }

    JSObject* target = this->target();
    auto performDefaultDefineOwnProperty = [&] {
        RELEASE_AND_RETURN(scope, target->methodTable()->defineOwnProperty(target, globalObject, propertyName, descriptor, shouldThrow));
    };

    Dispatch dispatch = dispatchFor(propertyName);
    if (dispatch == Dispatch::Ignore)
        return false;

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    if (dispatch == Dispatch::ToTarget)
        return performDefaultDefineOwnProperty();

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* definePropertyMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::definePropertyAtom(), HandlerTrap::DefineProperty);
    RETURN_IF_EXCEPTION(scope, false);

    if (!definePropertyMethod)
        return performDefaultDefineOwnProperty();

    JSObject* descriptorObject = constructObjectFromPropertyDescriptor(globalObject, descriptor);
    scope.assertNoException();
    ASSERT(descriptorObject);

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(identifierToSafePublicJSValue(vm, Identifier::fromUid(vm, propertyName.uid()))),
        JSValue::encode(descriptorObject),
    });
    JSValue trapResult = call(globalObject, definePropertyMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    if (!trapResultAsBool) {
        if (shouldThrow)
            throwTypeError(globalObject, scope, makeString("Proxy's 'defineProperty' trap returned falsy value for property '"_s, StringView(propertyName.uid()), '\'').impl());
        return false;
    }

    bool settingConfigurableToFalse = descriptor.configurablePresent() && !descriptor.configurable();
    if (!settingConfigurableToFalse && !isClosedOrHasFixedProperties(target))
        return true;

    PropertyDescriptor targetDescriptor;
    bool isTargetDescriptorDefined = target->getOwnPropertyDescriptor(globalObject, propertyName, targetDescriptor);
    RETURN_IF_EXCEPTION(scope, false);

    bool targetIsExtensible = target->isExtensible(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    if (!isTargetDescriptorDefined) {
        if (!targetIsExtensible) {
            throwTypeError(globalObject, scope, "Proxy's 'defineProperty' trap returned true even though getOwnPropertyDescriptor of the Proxy's target returned undefined and the target is non-extensible"_s);
            return false;
        }
        if (settingConfigurableToFalse) {
            throwTypeError(globalObject, scope, "Proxy's 'defineProperty' trap returned true for a non-configurable field even though getOwnPropertyDescriptor of the Proxy's target returned undefined"_s);
            return false;
        }

        return true;
    } 

    ASSERT(isTargetDescriptorDefined);
    bool isCurrentDefined = isTargetDescriptorDefined;
    const PropertyDescriptor& current = targetDescriptor;
    bool throwException = false;
    bool isCompatibleDescriptor = validateAndApplyPropertyDescriptor(globalObject, nullptr, propertyName, targetIsExtensible, descriptor, isCurrentDefined, current, throwException);
    RETURN_IF_EXCEPTION(scope, false);    
    if (!isCompatibleDescriptor) {
        throwTypeError(globalObject, scope, "Proxy's 'defineProperty' trap did not define a property on its target that is compatible with the trap's input descriptor"_s);
        return false;
    }
    if (settingConfigurableToFalse && targetDescriptor.configurable()) {
        throwTypeError(globalObject, scope, "Proxy's 'defineProperty' trap did not define a non-configurable property on its target even though the input descriptor to the trap said it must do so"_s);
        return false;
    }
    if (targetDescriptor.isDataDescriptor() && !targetDescriptor.configurable() && targetDescriptor.writable()) {
        if (descriptor.writablePresent() && !descriptor.writable()) {
            throwTypeError(globalObject, scope, "Proxy's 'defineProperty' trap returned true for a non-writable input descriptor when the target's property is non-configurable and writable"_s);
            return false;
        }
    }
    
    return true;
}

bool ProxyObject::defineOwnProperty(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, const PropertyDescriptor& descriptor, bool shouldThrow)
{
    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(object);
    return thisObject->performDefineOwnProperty(globalObject, propertyName, descriptor, shouldThrow);
}

bool ProxyObject::forwardsGetOwnPropertyNamesToTarget(DontEnumPropertiesMode dontEnumPropertiesMode)
{
    if (dontEnumPropertiesMode == DontEnumPropertiesMode::Exclude)
        return isKnownToHaveNoHandlerTraps(HandlerTrap::OwnKeys, HandlerTrap::GetOwnPropertyDescriptor);
    return isKnownToHaveNoHandlerTraps(HandlerTrap::OwnKeys);
}

// An 'ownKeys' trap cannot name them, so a caller that lists private names gets them from the object behind the proxies.
static void addNamesThatPassThroughProxies(JSGlobalObject* globalObject, JSObject* target, PropertyNameArrayBuilder& propertyNames)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    while (auto* proxy = dynamicDowncast<ProxyObject>(target)) {
        if (proxy->isRevoked()) {
            throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
            return;
        }
        target = proxy->target();
    }

    PropertyNameArrayBuilder targetNames(vm, PropertyNameMode::Symbols, PrivateSymbolMode::Include);
    target->methodTable()->getOwnPropertyNames(target, globalObject, targetNames, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, void());
    for (const Identifier& name : targetNames) {
        if (dispatchFor(name.impl()) == Dispatch::ToTarget)
            propertyNames.add(name);
    }
}

void ProxyObject::performGetOwnPropertyNames(JSGlobalObject* globalObject, PropertyNameArrayBuilder& propertyNames)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return;
    }
    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return;
    }

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* ownKeysMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::ownKeysAtom(), HandlerTrap::OwnKeys);
    RETURN_IF_EXCEPTION(scope, void());
    JSObject* target = this->target();
    if (!ownKeysMethod) {
        scope.release();
        target->methodTable()->getOwnPropertyNames(target, globalObject, propertyNames, DontEnumPropertiesMode::Include);
        return;
    }

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
    });
    JSValue trapResult = call(globalObject, ownKeysMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, void());

    if (!trapResult.isObject()) {
        throwTypeError(globalObject, scope, "Proxy handler's 'ownKeys' method must return an object"_s);
        return;
    }

    HashSet<UniquedStringImpl*> uncheckedResultKeys;
    forEachInArrayLike(globalObject, asObject(trapResult), [&] (JSValue value) -> bool {
        if (!value.isString() && !value.isSymbol()) {
            throwTypeError(globalObject, scope, "Proxy handler's 'ownKeys' method must return an array-like object containing only Strings and Symbols"_s);
            return false;
        }

        Identifier ident = value.toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, false);

        if (!uncheckedResultKeys.add(ident.impl()).isNewEntry) {
            throwTypeError(globalObject, scope, "Proxy handler's 'ownKeys' trap result must not contain any duplicate names"_s);
            return false;
        }

        propertyNames.add(ident);
        return true;
    });
    RETURN_IF_EXCEPTION(scope, void());

    if (propertyNames.privateSymbolMode() == PrivateSymbolMode::Include) [[unlikely]] {
        addNamesThatPassThroughProxies(globalObject, target, propertyNames);
        RETURN_IF_EXCEPTION(scope, void());
    }

    if (!isClosedOrHasFixedProperties(target))
        return;

    bool targetIsExensible = target->isExtensible(globalObject);
    RETURN_IF_EXCEPTION(scope, void());

    PropertyNameArrayBuilder targetKeys(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    target->methodTable()->getOwnPropertyNames(target, globalObject, targetKeys, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, void());
    HashSet<UniquedStringImpl*> targetNonConfigurableKeys;
    HashSet<UniquedStringImpl*> targetConfigurableKeys;
    for (const Identifier& ident : targetKeys) {
        PropertyDescriptor descriptor;
        bool isPropertyDefined = target->getOwnPropertyDescriptor(globalObject, ident.impl(), descriptor); 
        RETURN_IF_EXCEPTION(scope, void());
        if (isPropertyDefined && !descriptor.configurable())
            targetNonConfigurableKeys.add(ident.impl());
        else if (!targetIsExensible)
            targetConfigurableKeys.add(ident.impl());
    }

    for (UniquedStringImpl* impl : targetNonConfigurableKeys) {
        if (!uncheckedResultKeys.remove(impl)) {
            throwTypeError(globalObject, scope, makeString("Proxy object's 'target' has the non-configurable property '"_s, StringView(impl), "' that was not in the result from the 'ownKeys' trap"_s).impl());
            return;
        }
    }

    if (!targetIsExensible) {
        for (UniquedStringImpl* impl : targetConfigurableKeys) {
            if (!uncheckedResultKeys.remove(impl)) {
                throwTypeError(globalObject, scope, makeString("Proxy object's non-extensible 'target' has configurable property '"_s, StringView(impl), "' that was not in the result from the 'ownKeys' trap"_s).impl());
                return;
            }
        }

        if (uncheckedResultKeys.size()) {
            throwTypeError(globalObject, scope, "Proxy handler's 'ownKeys' method returned a key that was not present in its non-extensible target"_s);
            return;
        }
    }
}

void ProxyObject::performGetOwnEnumerablePropertyNames(JSGlobalObject* globalObject, PropertyNameArrayBuilder& propertyNames)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    PropertyNameArrayBuilder unfilteredNames(vm, propertyNames.propertyNameMode(), propertyNames.privateSymbolMode());
    performGetOwnPropertyNames(globalObject, unfilteredNames);
    RETURN_IF_EXCEPTION(scope, void());
    // Filtering DontEnum properties is observable in proxies and must occur after the invariant checks pass.
    for (const auto& propertyName : unfilteredNames) {
        PropertySlot slot(this, PropertySlot::InternalMethodType::GetOwnProperty);
        auto isPropertyDefined = getOwnPropertySlotCommon(globalObject, propertyName, slot);
        RETURN_IF_EXCEPTION(scope, void());
        if (!isPropertyDefined)
            continue;
        if (slot.attributes() & PropertyAttribute::DontEnum)
            continue;
        propertyNames.add(propertyName.impl());
    }
}

void ProxyObject::getOwnPropertyNames(JSObject* object, JSGlobalObject* globalObject, PropertyNameArrayBuilder& propertyNameArray, DontEnumPropertiesMode mode)
{
    ProxyObject* thisObject = uncheckedDowncast<ProxyObject>(object);
    if (mode == DontEnumPropertiesMode::Include)
        thisObject->performGetOwnPropertyNames(globalObject, propertyNameArray);
    else
        thisObject->performGetOwnEnumerablePropertyNames(globalObject, propertyNameArray);
}

bool ProxyObject::performSetPrototype(JSGlobalObject* globalObject, JSValue prototype, bool shouldThrowIfCantSet)
{
    NO_TAIL_CALLS();

    ASSERT(prototype.isObject() || prototype.isNull());

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return false;
    }

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return false;
    }

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* setPrototypeOfMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::setPrototypeOfAtom(), HandlerTrap::SetPrototypeOf);
    RETURN_IF_EXCEPTION(scope, false);

    JSObject* target = this->target();
    if (!setPrototypeOfMethod)
        RELEASE_AND_RETURN(scope, target->setPrototype(vm, globalObject, prototype, shouldThrowIfCantSet));

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
        JSValue::encode(prototype),
    });
    JSValue trapResult = call(globalObject, setPrototypeOfMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, false);

    bool trapResultAsBool = trapResult.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    
    if (!trapResultAsBool) {
        if (shouldThrowIfCantSet)
            throwTypeError(globalObject, scope, "Proxy 'setPrototypeOf' returned false indicating it could not set the prototype value. The operation was expected to succeed"_s);
        return false;
    }

    bool targetIsExtensible = target->isExtensible(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    if (targetIsExtensible)
        return true;

    JSValue targetPrototype = target->getPrototype(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    bool isSame = sameValue(globalObject, prototype, targetPrototype);
    RETURN_IF_EXCEPTION(scope, false);
    if (!isSame) {
        throwTypeError(globalObject, scope, "Proxy 'setPrototypeOf' trap returned true when its target is non-extensible and the new prototype value is not the same as the current prototype value. It should have returned false"_s);
        return false;
    }

    return true;
}

bool ProxyObject::setPrototype(JSObject* object, JSGlobalObject* globalObject, JSValue prototype, bool shouldThrowIfCantSet)
{
    return uncheckedDowncast<ProxyObject>(object)->performSetPrototype(globalObject, prototype, shouldThrowIfCantSet);
}

JSValue ProxyObject::performGetPrototype(JSGlobalObject* globalObject)
{
    NO_TAIL_CALLS();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return { };
    }

    JSValue handlerValue = this->handler();
    if (handlerValue.isNull()) {
        throwTypeError(globalObject, scope, s_proxyAlreadyRevokedErrorMessage);
        return { };
    }

    JSObject* handler = uncheckedDowncast<JSObject>(handlerValue);
    CallData callData;
    JSObject* getPrototypeOfMethod = getHandlerTrap(globalObject, handler, callData, Identifiers::getPrototypeOfAtom(), HandlerTrap::GetPrototypeOf);
    RETURN_IF_EXCEPTION(scope, { });

    JSObject* target = this->target();
    if (!getPrototypeOfMethod)
        RELEASE_AND_RETURN(scope, target->getPrototype(globalObject));

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(target),
    });
    JSValue trapResult = call(globalObject, getPrototypeOfMethod, callData, handler, ArgList { arguments.data(), arguments.size() });
    RETURN_IF_EXCEPTION(scope, { });

    if (!trapResult.isObject() && !trapResult.isNull()) {
        throwTypeError(globalObject, scope, "Proxy handler's 'getPrototypeOf' trap should either return an object or null"_s);
        return { };
    }

    bool targetIsExtensible = target->isExtensible(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (targetIsExtensible)
        return trapResult;

    JSValue targetPrototype = target->getPrototype(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    bool isSame = sameValue(globalObject, targetPrototype, trapResult);
    RETURN_IF_EXCEPTION(scope, { });
    if (!isSame) {
        throwTypeError(globalObject, scope, "Proxy's 'getPrototypeOf' trap for a non-extensible target should return the same value as the target's prototype"_s);
        return { };
    }

    return trapResult;
}

JSValue ProxyObject::getPrototype(JSObject* object, JSGlobalObject* globalObject)
{
    return uncheckedDowncast<ProxyObject>(object)->performGetPrototype(globalObject);
}

void ProxyObject::revoke(VM& vm)
{
    // This should only ever be called once and we should strictly transition from Object to null.
    RELEASE_ASSERT(!handler().isNull() && handler().isObject());
    internalField(Field::Handler).set(vm, this, jsNull());
}

bool ProxyObject::isRevoked() const
{
    return handler().isNull();
}

template<typename Visitor>
void ProxyObject::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<ProxyObject>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_handlerStructureID);
    visitor.append(thisObject->m_handlerPrototypeStructureID);
}

DEFINE_VISIT_CHILDREN(ProxyObject);

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
