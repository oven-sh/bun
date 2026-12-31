/*
 * Copyright (C) 2021 Apple Inc. All rights reserved.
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

#include "JSObjectInlines.h"
#include "MarkedVector.h"
#include "ObjectConstructor.h"
#include "PropertyNameArray.h"
#include "StructureArrayStorageInlines.h"
#include "StructureCreateInlines.h"

#if ENABLE(AOT)
#include "AOTPropertyWalkInlines.h"
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

inline Structure* ObjectConstructor::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(InternalFunctionType, StructureFlags), info());
}

ALWAYS_INLINE bool canPerformFastPropertyNameEnumerationForJSONStringifyWithSideEffect(Structure* structure)
{
    // We do not check GetterSetter, CustomGetterSetter. GetterSetter and CustomGetterSetter will be invoked, and we fall back to the a bit more generic mode when we detect structure transition.
    if (structure->typeInfo().overridesGetOwnPropertySlot())
        return false;
    if (structure->typeInfo().overridesAnyFormOfGetOwnPropertyNames())
        return false;
    if (hasIndexedProperties(structure->indexingType()))
        return false;
    if (structure->isUncacheableDictionary())
        return false;
    if (structure->hasNonReifiedStaticProperties())
        return false;
    return true;
}

ALWAYS_INLINE void forEachEnumerableOwnProperty(JSGlobalObject* globalObject, JSObject* object, PropertyNameMode propertyNameMode, NOESCAPE const Invocable<void(VM&, JSGlobalObject*, const Identifier&, JSValue)> auto& callback)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // We cannot use DontEnumPropertiesMode::Exclude: enumerability can change during the loop, and a Proxy would observe the extra [[GetOwnProperty]].
    PropertyNameArrayBuilder propertyNames(vm, propertyNameMode, PrivateSymbolMode::Exclude);
    object->methodTable()->getOwnPropertyNames(object, globalObject, propertyNames, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, void());

    for (const auto& propertyName : propertyNames) {
        ASSERT(!propertyName.isPrivateName());

        PropertySlot slot(object, PropertySlot::InternalMethodType::GetOwnProperty);
        bool hasProperty = object->methodTable()->getOwnPropertySlot(object, globalObject, propertyName, slot);
        RETURN_IF_EXCEPTION(scope, void());
        if (!hasProperty)
            continue;
        if (slot.attributes() & PropertyAttribute::DontEnum)
            continue;

        JSValue value;
        if (!slot.isTaintedByOpaqueObject()) [[likely]]
            value = slot.getValue(globalObject, propertyName);
        else
            value = object->get(globalObject, propertyName);
        RETURN_IF_EXCEPTION(scope, void());

        callback(vm, globalObject, propertyName, value);
        RETURN_IF_EXCEPTION(scope, void());
    }
}

ALWAYS_INLINE void objectAssignIndexedPropertiesFast(JSGlobalObject* globalObject, JSObject* target, JSObject* source)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    ASSERT(source != target);
    source->forEachOwnElement<>([&](unsigned index, JSValue value) {
        target->putDirectIndex(globalObject, index, value);
        RETURN_IF_EXCEPTION(scope, IterationStatus::Done);
        return IterationStatus::Continue;
    });
    RETURN_IF_EXCEPTION(scope, void());
}

ALWAYS_INLINE bool checkStructureForClone(Structure* structure, bool requiresQuickEnumeration = true)
{
    static constexpr bool verbose = false;

    if (structure->typeInfo().type() != FinalObjectType) {
        dataLogLnIf(verbose, "target is not final object");
        return false;
    }

    if (structure->isDictionary()) {
        dataLogLnIf(verbose, "target is dictionary");
        return false;
    }

    if (hasIndexedProperties(structure->indexingType())) {
        dataLogLnIf(verbose, "target has indexing mode");
        return false;
    }

    if (structure->mayBePrototype()) {
        dataLogLnIf(verbose, "target may be prototype");
        return false;
    }

    if (structure->didPreventExtensions()) {
        dataLogLnIf(verbose, "target has didPreventExtensions");
        return false;
    }

    if (structure->hasBeenFlattenedBefore()) {
        dataLogLnIf(verbose, "target has flattened before");
        return false;
    }

    if (structure->hasBeenDictionary()) {
        dataLogLnIf(verbose, "target has been dictionary");
        return false;
    }

    if (structure->isBrandedStructure()) {
        dataLogLnIf(verbose, "target has isBrandedStructure");
        return false;
    }

    if (structure->hasPolyProto()) {
        dataLogLnIf(verbose, "target has PolyProto");
        return false;
    }

    if (structure->hasReadOnlyOrGetterSetterPropertiesExcludingProto()) {
        dataLogLnIf(verbose, "target has non-writable properties");
        return false;
    }

    if (structure->hasNonEnumerableProperties()) {
        dataLogLnIf(verbose, "target has non-enumerable properties");
        return false;
    }

    if (structure->hasNonConfigurableProperties()) {
        dataLogLnIf(verbose, "target has non-configurable properties");
        return false;
    }

    if (requiresQuickEnumeration && !structure->isQuickPropertyAccessAllowedForEnumeration()) {
        dataLogLnIf(verbose, "target has symbol properties (right now we disable this optimization in this case since we cannot detect private symbol properties)");
        return false;
    }

    return true;
}


ALWAYS_INLINE bool objectCloneFast(VM& vm, JSFinalObject* target, JSObject* source)
{
    static constexpr bool verbose = false;

    Structure* targetStructure = target->structure();
    Structure* sourceStructure = source->structure();

    ASSERT(sourceStructure->canPerformFastPropertyEnumerationCommon());

    if (targetStructure->seenProperties().bits()) {
        dataLogLnIf(verbose, "target already has properties");
        return false;
    }

    if (!checkStructureForClone(targetStructure))
        return false;

    if (targetStructure->transitionWatchpointSetIsStillValid()) {
        dataLogLnIf(verbose, "target transitionWatchpointSetIsStillValid");
        return false;
    }

    if (targetStructure->didTransition()) {
        dataLogLnIf(verbose, "target did some transition, indicating non pure empty structure");
        return false;
    }

    // If the sourceStructure is frozen, or has immutable properties, we retrieve the last one before that transition.
    if (sourceStructure->transitionKind() == TransitionKind::Freeze || sourceStructure->transitionKind() == TransitionKind::MakePropertiesImmutable) {
        dataLogLnIf(verbose, "source was frozen. Let's look into the previous structure");
        sourceStructure = sourceStructure->previousID();
        if (!sourceStructure)
            return false;

        dataLogLnIf(verbose, "source should have ArrayStorage since it was frozen. Let's see whether it is empty and we can quickly get the previous structure without ArrayStorage.");
        if (sourceStructure->transitionKind() == TransitionKind::AllocateArrayStorage && !source->canHaveExistingOwnIndexedProperties()) {
            sourceStructure = sourceStructure->previousID();
            if (!sourceStructure)
                return false;
        }
    }

    if (!checkStructureForClone(sourceStructure))
        return false;

    if (!sourceStructure->didTransition()) {
        dataLogLnIf(verbose, "source didn't do some transition, indicating pure empty structure, not trying to use the fast path since we would like to see target as transitioned before at final form");
        return false;
    }

    if (targetStructure->inlineCapacity() != sourceStructure->inlineCapacity()) {
        dataLogLnIf(verbose, "source and target has different inline capacity");
        return false;
    }

    if (targetStructure->realm() != sourceStructure->realm()) {
        dataLogLnIf(verbose, "source and target has different globalObject");
        return false;
    }

    if (targetStructure->storedPrototype() != sourceStructure->storedPrototype()) {
        dataLogLnIf(verbose, "__proto__ is different");
        return false;
    }

    dataLogLnIf(verbose, "Use fast cloning!");

    bool canCopyInlineStorage = source->hasInlineStorage();

    unsigned propertyCapacity = sourceStructure->outOfLineCapacity();
    if (propertyCapacity) {
        Butterfly* newButterfly = Butterfly::createUninitialized(vm, target, 0, propertyCapacity, /* hasIndexingHeader */ false, 0);
        // memcpy is fine since newButterfly is not tied to any object yet.
        memcpy(newButterfly->propertyStorage() - propertyCapacity, source->butterfly()->propertyStorage() - propertyCapacity, propertyCapacity * sizeof(EncodedJSValue));
        if (canCopyInlineStorage)
            gcSafeMemcpy(target->inlineStorage(), source->inlineStorage(), sourceStructure->inlineCapacity() * sizeof(EncodedJSValue));
        target->nukeStructureAndSetButterfly(vm, targetStructure->id(), newButterfly);
    } else if (canCopyInlineStorage)
        gcSafeMemcpy(target->inlineStorage(), source->inlineStorage(), sourceStructure->inlineCapacity() * sizeof(EncodedJSValue));
    target->setStructure(vm, sourceStructure);

    vm.writeBarrier(target);

    return true;
}

ALWAYS_INLINE JSObject* tryCreateObjectViaCloning(VM& vm, JSGlobalObject* globalObject, JSObject* source)
{
    static constexpr bool verbose = false;

    Structure* sourceStructure = source->structure();

    ASSERT(sourceStructure->canPerformFastPropertyEnumerationCommon());

    // If the sourceStructure is frozen, or has immutable properties, we retrieve the last one before that transition.
    if (sourceStructure->transitionKind() == TransitionKind::Freeze || sourceStructure->transitionKind() == TransitionKind::MakePropertiesImmutable) {
        dataLogLnIf(verbose, "source was frozen. Let's look into the previous structure");
        sourceStructure = sourceStructure->previousID();
        if (!sourceStructure)
            return nullptr;

        dataLogLnIf(verbose, "source should have ArrayStorage since it was frozen. Let's see whether it is empty and we can quickly get the previous structure without ArrayStorage.");
        if (sourceStructure->transitionKind() == TransitionKind::AllocateArrayStorage && !source->canHaveExistingOwnIndexedProperties()) {
            sourceStructure = sourceStructure->previousID();
            if (!sourceStructure)
                return nullptr;
        }
    }

    if (!checkStructureForClone(sourceStructure))
        return nullptr;

    if (!sourceStructure->didTransition()) {
        dataLogLnIf(verbose, "source didn't do some transition, indicating pure empty structure, not trying to use the fast path since we would like to see target as transitioned before at final form");
        return nullptr;
    }

    if (globalObject != sourceStructure->realm()) {
        dataLogLnIf(verbose, "source and target has different globalObject");
        return nullptr;
    }

    if (sourceStructure->storedPrototype() != globalObject->objectPrototype()) {
        dataLogLnIf(verbose, "__proto__ is different");
        return nullptr;
    }

    dataLogLnIf(verbose, "Use fast cloning!");

    unsigned propertyCapacity = source->butterfly() ? sourceStructure->outOfLineCapacity() : 0;
    if (!propertyCapacity)
        return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, sourceStructure, nullptr, source->inlineStorage());

    DeferGC deferGC(vm);
    Butterfly* newButterfly = Butterfly::createUninitialized(vm, nullptr, 0, propertyCapacity, /* hasIndexingHeader */ false, 0);
    // memcpy is fine since newButterfly is not tied to any object yet.
    memcpy(newButterfly->propertyStorage() - propertyCapacity, source->butterfly()->propertyStorage() - propertyCapacity, propertyCapacity * sizeof(EncodedJSValue));
    return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, sourceStructure, newButterfly, source->inlineStorage());
}

ALWAYS_INLINE bool objectAssignFast(JSGlobalObject* globalObject, JSFinalObject* target, JSObject* source, Vector<UniquedStringImpl*, 8>& properties, MarkedArgumentBuffer& values)
{
    // |source| Structure does not have any getters. And target can perform fast put.
    // So enumerating properties and putting properties are non observable.

    // FIXME: It doesn't seem like we should have to do this in two phases, but
    // we're running into crashes where it appears that source is transitioning
    // under us, and even ends up in a state where it has a null butterfly. My
    // leading hypothesis here is that we fire some value replacement watchpoint
    // that ends up transitioning the structure underneath us.
    // https://bugs.webkit.org/show_bug.cgi?id=187837

    // FIXME: This fast path is very similar to ObjectConstructor' one. But extracting it to a function caused performance
    // regression in object-assign-replace. Since the code is small and fast path, we keep both.

    // Do not clear since Vector::clear shrinks the backing store.
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    properties.shrink(0);
    values.clear();

    ASSERT(!target->structure()->isCompiledStructure());

    if (source->hasNonReifiedStaticProperties())
        return false;

    Structure* sourceStructure = source->structure();
    if (!sourceStructure->canPerformFastPropertyEnumerationCommon()) {
#if ENABLE(AOT)
        if (sourceStructure->isCompiledStructure()) {
            EnsureStillAliveScope sourceScope(source);
            JSObject* holder = AOT::PropertyWalk::objectHoldingIndexedProperties(source);
            bool hasElements = holder && holder->canHaveExistingOwnIndexedProperties();
            if (hasElements && (target->structure()->holesMustForwardToPrototype(target) || target->inSparseIndexingMode())) [[unlikely]]
                return false;
            auto result = AOT::PropertyWalk::forEachOwnPropertyAsCreatedAfterPreparingInline(globalObject, source, [&](const AOT::PropertyWalk::OwnProperty& property) {
                if ((property.attributes & PropertyAttribute::DontEnum) || PropertyName(property.name).isPrivateName())
                    return IterationStatus::Continue;
                if (property.name == Identifiers::underscoreProtoAtom().impl())
                    return IterationStatus::Done;
                properties.append(property.name);
                values.appendWithCrashOnOverflow(property.value);
                return IterationStatus::Continue;
            }, AOT::PropertyWalk::Elements::Skip);
            RETURN_IF_EXCEPTION(scope, { });
            if (result != AOT::PropertyWalk::Result::Completed)
                return false;
            if (hasElements) {
                objectAssignIndexedPropertiesFast(globalObject, target, holder);
                RETURN_IF_EXCEPTION(scope, { });
            }
            if (properties.size())
                target->putOwnDataPropertyBatching(vm, properties.mutableSpan().data(), values.data(), properties.size());
            return true;
        }
#endif
        return false;
    }

    if (objectCloneFast(vm, target, source))
        return true;

    if (source->canHaveExistingOwnIndexedGetterSetterProperties())
        return false;

    // putDirectIndex() defines an element: in sparse indexing mode that would replace the attributes of an existing one.
    if (source->canHaveExistingOwnIndexedProperties() && (target->structure()->holesMustForwardToPrototype(target) || target->inSparseIndexingMode())) [[unlikely]]
        return false;

    EnsureStillAliveScope sourceStructureScope(sourceStructure);
    sourceStructure->forEachProperty(vm, [&](const PropertyTableEntry& entry) -> bool {
        if (entry.attributes() & PropertyAttribute::DontEnum)
            return true;

        PropertyName propertyName(entry.key());
        if (propertyName.isPrivateName())
            return true;

        properties.append(entry.key()); // sourceStructure ensures the lifetimes of these strings.
        values.appendWithCrashOnOverflow(source->getDirect(entry.offset()));

        return true;
    });

    if (source->canHaveExistingOwnIndexedProperties() && source != target) {
        objectAssignIndexedPropertiesFast(globalObject, target, source);
        RETURN_IF_EXCEPTION(scope, { });
    }

    // Actually, assigning with empty object (option for example) is common. (`Object.assign(defaultOptions, passedOptions)` where `passedOptions` is empty object.)
    if (properties.size())
        target->putOwnDataPropertyBatching(vm, properties.mutableSpan().data(), values.data(), properties.size());

    return true;
}


} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
