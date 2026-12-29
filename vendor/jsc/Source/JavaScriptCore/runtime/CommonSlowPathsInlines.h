/*
 * Copyright (C) 2020 Apple Inc. All rights reserved.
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

#include "BytecodeStructs.h"
#include "ClonedArguments.h"
#include "CommonSlowPaths.h"
#include "DirectArguments.h"
#include "JSArrayBufferViewInlines.h"
#include "JSGlobalLexicalEnvironment.h"
#include "JSSetInlines.h"
#include "ScopedArguments.h"
#include "SymbolTableInlines.h"

namespace JSC::CommonSlowPaths {

template<typename Metadata>
void cacheGlobalLexicalVar(CodeBlock* codeBlock, Metadata& metadata, JSGlobalLexicalEnvironment* globalLexicalEnvironment, const Identifier& ident)
{
    ResolveType newResolveType = needsVarInjectionChecks(metadata.m_getPutInfo.resolveType()) ? GlobalLexicalVarWithVarInjectionChecks : GlobalLexicalVar;
    InlineWatchpointSet* watchpointSet;
    ScopeOffset offset;
    {
        SymbolTable* symbolTable = globalLexicalEnvironment->symbolTable();
        ConcurrentJSLocker locker(symbolTable->m_lock);
        auto iter = symbolTable->find(locker, ident.impl());
        // The slow path also lands here when the lookup found the property further up the prototype chain,
        // in which case there is no symbol table entry to cache.
        if (iter == symbolTable->end(locker))
            return;
        watchpointSet = iter->value.watchpointSet();
        offset = iter->value.scopeOffset();
    }
    ConcurrentJSLocker locker(codeBlock->m_lock);
    metadata.m_getPutInfo = GetPutInfo(metadata.m_getPutInfo.resolveMode(), newResolveType, metadata.m_getPutInfo.initializationMode(), metadata.m_getPutInfo.ecmaMode());
    if constexpr (std::is_same_v<Metadata, OpPutToScope::Metadata>)
        metadata.m_watchpointSet = watchpointSet;
    metadata.m_operand = reinterpret_cast<uintptr_t>(globalLexicalEnvironment->variableAt(offset).slot());
}

inline void tryCachePutToScopeGlobal(
    JSGlobalObject* globalObject, CodeBlock* codeBlock, OpPutToScope& bytecode, JSObject* scope,
    PutPropertySlot& slot, const Identifier& ident)
{
    // Covers implicit globals. Since they don't exist until they first execute, we didn't know how to cache them at compile time.
    auto& metadata = bytecode.metadata(codeBlock);
    ResolveType resolveType = metadata.m_getPutInfo.resolveType();

    switch (resolveType) {
    case UnresolvedProperty:
    case UnresolvedPropertyWithVarInjectionChecks: {
        if (scope->isGlobalObject()) {
            ResolveType newResolveType = needsVarInjectionChecks(resolveType) ? GlobalPropertyWithVarInjectionChecks : GlobalProperty;
            resolveType = newResolveType; // Allow below caching mechanism to kick in.
            ConcurrentJSLocker locker(codeBlock->m_lock);
            metadata.m_getPutInfo = GetPutInfo(metadata.m_getPutInfo.resolveMode(), newResolveType, metadata.m_getPutInfo.initializationMode(), metadata.m_getPutInfo.ecmaMode());
            break;
        }
        [[fallthrough]];
    }
    case GlobalProperty:
    case GlobalPropertyWithVarInjectionChecks: {
        // Global Lexical Binding Epoch is changed. Update op_get_from_scope from GlobalProperty to GlobalLexicalVar.
        if (scope->isGlobalLexicalEnvironment()) {
            auto* globalLexicalEnvironment = uncheckedDowncast<JSGlobalLexicalEnvironment>(scope);
            if (getVM(globalObject).hasCompiledCode() && globalLexicalEnvironment->symbolTable()->get(ident.impl()).isReadOnly())
                return;
            cacheGlobalLexicalVar(codeBlock, metadata, globalLexicalEnvironment, ident);
            return;
        }
        break;
    }
    default:
        return;
    }

    if (resolveType == GlobalProperty || resolveType == GlobalPropertyWithVarInjectionChecks) {
        VM& vm = getVM(globalObject);
        JSGlobalObject* globalObject = codeBlock->globalObject();
        ASSERT(globalObject == scope || globalObject->varInjectionWatchpointSet().hasBeenInvalidated());
        if (!slot.isCacheablePut()
            || slot.base() != scope
            || scope != globalObject
            || !scope->structure()->propertyAccessesAreCacheable())
            return;

        if (slot.type() == PutPropertySlot::NewProperty) {
            // Don't cache if we've done a transition. We want to detect the first replace so that we
            // can invalidate the watchpoint.
            return;
        }

        Structure* structure = scope->structure();
        structure->didCachePropertyReplacement(vm, slot.cachedOffset());

        {
            ConcurrentJSLocker locker(codeBlock->m_lock);
            metadata.m_structureID.setWithoutWriteBarrier(structure);
            metadata.m_operand = slot.cachedOffset();
        }
        vm.writeBarrier(codeBlock);
    }
}

// The property lookup for get_from_scope's slow paths. scopeObject is what resolve_scope returned.
inline bool shouldThrowForMissingVariable(JSObject* environment, GetPutInfo getPutInfo)
{
    return getPutInfo.resolveMode() == ThrowIfNotFound && (getPutInfo.ecmaMode().isStrict() || environment->inherits<JSScope>());
}

template<typename CallbackWhenNoException>
ALWAYS_INLINE typename std::invoke_result<CallbackWhenNoException, bool, PropertySlot&>::type getPropertySlotForGetFromScope(JSGlobalObject* globalObject, JSObject* scopeObject, PropertyName propertyName, CallbackWhenNoException callback)
{
#if USE(BUN_JSC_ADDITIONS)
    // A Proxy's [[Get]] always finds the property. So with a Proxy in the global object's prototype chain, a global that
    // doesn't exist would read as undefined instead of throwing a ReferenceError. Ask [[HasProperty]] first, as GetBindingValue does.
    bool hasProxy = false;
    for (JSValue prototype = scopeObject->isGlobalObject() ? scopeObject->getPrototypeDirect() : jsNull(); prototype.isObject() && !hasProxy; prototype = asObject(prototype)->getPrototypeDirect())
        hasProxy = asObject(prototype)->type() == ProxyObjectType;
    if (hasProxy) [[unlikely]] {
        VM& vm = getVM(globalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        bool found = scopeObject->hasProperty(globalObject, propertyName);
        RETURN_IF_EXCEPTION(scope, { });
        if (found)
            RELEASE_AND_RETURN(scope, scopeObject->getPropertySlot(globalObject, propertyName, callback));
        PropertySlot slot(scopeObject, PropertySlot::InternalMethodType::Get);
        RELEASE_AND_RETURN(scope, callback(false, slot));
    }
#endif
    return scopeObject->getPropertySlot(globalObject, propertyName, callback);
}

inline void tryCacheGetFromScopeGlobal(
    JSGlobalObject* globalObject, CodeBlock* codeBlock, VM& vm, OpGetFromScope& bytecode, JSObject* scope, PropertySlot& slot, const Identifier& ident)
{
    auto& metadata = bytecode.metadata(codeBlock);
    ResolveType resolveType = metadata.m_getPutInfo.resolveType();

    switch (resolveType) {
    case UnresolvedProperty:
    case UnresolvedPropertyWithVarInjectionChecks: {
        if (scope->isGlobalObject()) {
            ResolveType newResolveType = needsVarInjectionChecks(resolveType) ? GlobalPropertyWithVarInjectionChecks : GlobalProperty;
            resolveType = newResolveType; // Allow below caching mechanism to kick in.
            ConcurrentJSLocker locker(codeBlock->m_lock);
            metadata.m_getPutInfo = GetPutInfo(metadata.m_getPutInfo.resolveMode(), newResolveType, metadata.m_getPutInfo.initializationMode(), metadata.m_getPutInfo.ecmaMode());
            break;
        }
        [[fallthrough]];
    }
    case GlobalProperty:
    case GlobalPropertyWithVarInjectionChecks: {
        // Global Lexical Binding Epoch is changed. Update op_get_from_scope from GlobalProperty to GlobalLexicalVar.
        if (scope->isGlobalLexicalEnvironment()) {
            cacheGlobalLexicalVar(codeBlock, metadata, uncheckedDowncast<JSGlobalLexicalEnvironment>(scope), ident);
            return;
        }
        break;
    }
    default:
        return;
    }

    // Covers implicit globals. Since they don't exist until they first execute, we didn't know how to cache them at compile time.
    if (resolveType == GlobalProperty || resolveType == GlobalPropertyWithVarInjectionChecks) {
        ASSERT(scope == globalObject || globalObject->varInjectionWatchpointSet().hasBeenInvalidated());
        if (slot.isCacheableValue() && slot.slotBase() == scope && scope == globalObject && scope->structure()->propertyAccessesAreCacheable()) {
            Structure* structure = scope->structure();
            {
                ConcurrentJSLocker locker(codeBlock->m_lock);
                metadata.m_structureID.setWithoutWriteBarrier(structure);
                metadata.m_operand = slot.cachedOffset();
            }
            vm.writeBarrier(codeBlock);
            structure->startWatchingPropertyForReplacements(vm, slot.cachedOffset());
        }
    }
}

ALWAYS_INLINE JSCellButterfly* trySpreadFast(JSGlobalObject* globalObject, JSCell* iterable)
{
    if (isJSArray(iterable)) {
        JSArray* array = uncheckedDowncast<JSArray>(iterable);
        if (array->isIteratorProtocolFastAndNonObservable()) {
            // JSCellButterfly::createFromArray does not consult the prototype chain,
            // so we must be sure that not consulting the prototype chain would
            // produce the same value during iteration.
            return JSCellButterfly::createFromArray(globalObject, globalObject->vm(), array);
        }
        return nullptr;
    }

    switch (iterable->type()) {
    case StringType: {
        if (globalObject->isStringPrototypeIteratorProtocolFastAndNonObservable()) [[likely]]
            return JSCellButterfly::createFromString(globalObject, uncheckedDowncast<JSString>(iterable));
        return nullptr;
    }
    case ClonedArgumentsType: {
        auto* arguments = uncheckedDowncast<ClonedArguments>(iterable);
        if (arguments->isIteratorProtocolFastAndNonObservable()) [[likely]]
            return JSCellButterfly::createFromClonedArguments(globalObject, arguments);
        return nullptr;
    }
    case DirectArgumentsType: {
        auto* arguments = uncheckedDowncast<DirectArguments>(iterable);
        if (arguments->isIteratorProtocolFastAndNonObservable()) [[likely]]
            return JSCellButterfly::createFromDirectArguments(globalObject, arguments);
        return nullptr;
    }
    case ScopedArgumentsType: {
        auto* arguments = uncheckedDowncast<ScopedArguments>(iterable);
        if (arguments->isIteratorProtocolFastAndNonObservable()) [[likely]]
            return JSCellButterfly::createFromScopedArguments(globalObject, arguments);
        return nullptr;
    }
    case JSSetType: {
        auto* set = uncheckedDowncast<JSSet>(iterable);
        if (set->isIteratorProtocolFastAndNonObservable()) [[likely]]
            return JSCellButterfly::createFromSet(globalObject, set);
        return nullptr;
    }
#define CASE_TYPED_ARRAY_TYPE(name) case name##ArrayType:
    FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(CASE_TYPED_ARRAY_TYPE)
#undef CASE_TYPED_ARRAY_TYPE
    {
        auto* view = uncheckedDowncast<JSArrayBufferView>(iterable);
        if (!view->isOutOfBounds() && view->isIteratorProtocolFastAndNonObservable()) [[likely]]
            return JSCellButterfly::createFromTypedArray(globalObject, view);
        return nullptr;
    }
    default:
        return nullptr;
    }
}

ALWAYS_INLINE JSValue getByValObject(JSGlobalObject* globalObject, VM& vm, JSObject* base, PropertyName propertyName)
{
    Structure& structure = *base->structure();
    if (JSCell::canUseFastGetOwnProperty(structure)) {
        if (JSValue result = base->fastGetOwnProperty(vm, structure, propertyName))
            return result;
        if (structure.hasMonoProto() && structure.storedPrototype().isNull() && structure.typeInfo().isFinalObject()) {
            if (std::optional<uint32_t> index = parseIndex(propertyName))
                return base->get(globalObject, *index);
            return jsUndefined();
        }
    }
    return base->get(globalObject, propertyName);
}

inline void opEnumeratorPutByVal(JSGlobalObject* globalObject, JSValue baseValue, JSValue propertyNameValue, JSValue value, ECMAMode ecmaMode, unsigned index, JSPropertyNameEnumerator::Flag mode, JSPropertyNameEnumerator* enumerator, ArrayProfile* arrayProfile = nullptr, uint8_t* enumeratorMetadata = nullptr)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    switch (mode) {
    case JSPropertyNameEnumerator::IndexedMode: {
        if (arrayProfile) {
            if (baseValue.isCell()) [[likely]]
                arrayProfile->observeStructureID(baseValue.asCell()->structureID());
        }
        scope.release();
        baseValue.putByIndex(globalObject, static_cast<unsigned>(index), value, ecmaMode.isStrict());
        return;
    }
    case JSPropertyNameEnumerator::OwnStructureMode: {
        if (baseValue.isCell()) [[likely]] {
            auto* baseCell = baseValue.asCell();
            auto* structure = baseCell->structure();
            // Whoever gives a property of a prototype another value tells those who have looked it up from below, and a store by offset tells nobody.
            if (structure->id() == enumerator->cachedStructureIDForNamesAndOffsets() && !structure->mayHaveImmutableProperties() && !structure->isWatchingReplacement() && !structure->hasReadOnlyOrGetterSetterPropertiesExcludingProto() && !(structure->mayBePrototype() && vm.hasCompiledCode())) {
                // We'll only match the structure ID if the base is an object.
                ASSERT(index < enumerator->endStructurePropertyIndex());
                scope.release();
                asObject(baseValue)->putDirectOffset(vm, index < enumerator->cachedInlineCapacity() ? index : index - enumerator->cachedInlineCapacity() + firstOutOfLineOffset, value);
                return;
            }
        }
        if (enumeratorMetadata)
            *enumeratorMetadata |= static_cast<uint8_t>(JSPropertyNameEnumerator::HasSeenOwnStructureModeStructureMismatch);
        [[fallthrough]];
    }

    case JSPropertyNameEnumerator::GenericMode: {
        if (arrayProfile && baseValue.isCell() && mode != JSPropertyNameEnumerator::OwnStructureMode)
            arrayProfile->observeStructureID(baseValue.asCell()->structureID());
        JSString* string = asString(propertyNameValue);
        auto propertyName = string->toIdentifier(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        scope.release();
        PutPropertySlot slot(baseValue, ecmaMode.isStrict());
        baseValue.put(globalObject, propertyName, value, slot);
        return;
    }

    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    };
    RELEASE_ASSERT_NOT_REACHED();
}

} // namespace JSC::CommonSlowPaths
