/*
 * Copyright (C) 2014-2023 Apple Inc. All rights reserved.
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

#pragma once

#include <JavaScriptCore/BuiltinUtils.h>
#include <JavaScriptCore/BytecodeIntrinsicRegistry.h>
#include <JavaScriptCore/Identifiers.h>
#include <JavaScriptCore/JSCBuiltins.h>
#include <span>
#include <wtf/Lock.h>
#include <wtf/RobinHoodHashMap.h>
#include <wtf/RobinHoodHashSet.h>
#include <wtf/TZoneMalloc.h>

namespace JSC {

#define DECLARE_BUILTIN_SYMBOL_ACCESSOR(name) \
    const JSC::Identifier& name##Symbol() const { return Identifiers::name##Symbol(); }
#define DECLARE_BUILTIN_IDENTIFIER_ACCESSOR_IN_JSC(name) \
    const JSC::Identifier& name##PublicName() const { return Identifiers::name##Atom(); } \
    const JSC::Identifier& name##PrivateName() const { return Identifiers::name##PrivateName(); }
#define DECLARE_BUILTIN_OVERRIDDEN_NAME_ACCESSOR_IN_JSC(name, string) \
    const JSC::Identifier& name() const { return Identifiers::name##Atom(); }


#define JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(macro) \
    macro(hasInstance) \
    macro(isConcatSpreadable) \
    macro(asyncIterator) \
    macro(iterator) \
    macro(match) \
    macro(matchAll) \
    macro(replace) \
    macro(search) \
    macro(species) \
    macro(split) \
    macro(toPrimitive) \
    macro(toStringTag) \
    macro(unscopables) \
    macro(dispose) \
    macro(asyncDispose)

#if ENABLE(SHADOW_REALM)
#define JSC_SHADOW_REALM_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(macro) \
    macro(ShadowRealm)
#else
#define JSC_SHADOW_REALM_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(macro)
#endif

#define JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(macro) \
    JSC_COMMON_BYTECODE_INTRINSIC_FUNCTIONS_EACH_NAME(macro) \
    JSC_COMMON_BYTECODE_INTRINSIC_CONSTANTS_EACH_NAME(macro) \
    macro(add) \
    macro(applyFunction) \
    macro(assert) \
    macro(callFunction) \
    macro(charCodeAt) \
    macro(executor) \
    macro(iteratedObject) \
    macro(iteratedString) \
    macro(promise) \
    macro(Object) \
    macro(Number) \
    macro(Array) \
    macro(ArrayBuffer) \
    JSC_SHADOW_REALM_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(macro) \
    macro(RegExp) \
    macro(Iterator) \
    macro(min) \
    macro(create) \
    macro(defineProperty) \
    macro(defaultPromiseThen) \
    macro(Set) \
    macro(Map) \
    macro(throwTypeErrorFunction) \
    macro(typedArrayLength) \
    macro(BuiltinLog) \
    macro(BuiltinDescribe) \
    macro(homeObject) \
    macro(resolvePromise) \
    macro(rejectPromise) \
    macro(fulfillPromise) \
    macro(markPromiseAsHandled) \
    macro(isPromiseStatePending) \
    macro(resolvePromiseWithFirstResolvingFunctionCallCheck) \
    macro(rejectPromiseWithFirstResolvingFunctionCallCheck) \
    macro(fulfillPromiseWithFirstResolvingFunctionCallCheck) \
    macro(newResolvedPromise) \
    macro(newRejectedPromise) \
    macro(resolveWithInternalMicrotaskForAsyncAwait) \
    macro(asyncGeneratorPrototypeNext) \
    macro(asyncIteratorPrototypeSymbolAsyncIterator) \
    macro(asyncFunctionDrive) \
    macro(newHandledRejectedPromise) \
    macro(promiseReturnUndefinedOnFulfilled) \
    macro(promiseResolve) \
    macro(promiseReject) \
    macro(promiseResolveWithThen) \
    macro(performPromiseThen) \
    macro(resolve) \
    macro(reject) \
    macro(push) \
    macro(repeatCharacter) \
    macro(starDefault) \
    macro(starNamespace) \
    macro(starSource) \
    macro(then) \
    macro(keys) \
    macro(values) \
    macro(set) \
    macro(clear) \
    macro(defer) \
    macro(delete) \
    macro(size) \
    macro(shift) \
    macro(staticInitializerBlock) \
    macro(Int8Array) \
    macro(Int16Array) \
    macro(Int32Array) \
    macro(Uint8Array) \
    macro(Uint8ClampedArray) \
    macro(Uint16Array) \
    macro(Uint32Array) \
    macro(Float16Array) \
    macro(Float32Array) \
    macro(Float64Array) \
    macro(BigInt64Array) \
    macro(BigUint64Array) \
    macro(exec) \
    macro(generator) \
    macro(generatorNext) \
    macro(generatorState) \
    macro(generatorValue) \
    macro(generatorThis) \
    macro(generatorResumeMode) \
    macro(this) \
    macro(toIntegerOrInfinity) \
    macro(toLength) \
    macro(importInRealm) \
    macro(evalFunction) \
    macro(evalInRealm) \
    macro(moveFunctionToRealm) \
    macro(newTargetLocal) \
    macro(derivedConstructor) \
    macro(isTypedArrayView) \
    macro(isSharedTypedArrayView) \
    macro(isResizableOrGrowableSharedTypedArrayView) \
    macro(isTypedArrayOutOfBounds) \
    macro(typedArrayFromFast) \
    macro(instanceOf) \
    macro(isArray) \
    macro(sameValue) \
    macro(regExpCreate) \
    macro(isRegExp) \
    macro(isFinite) \
    macro(makeTypeError) \
    macro(AggregateError) \
    macro(mapStorage) \
    macro(mapIterationNext) \
    macro(mapIterationEntry) \
    macro(mapIterationEntryKey) \
    macro(mapIterationEntryValue) \
    macro(setStorage) \
    macro(setIterationNext) \
    macro(setIterationEntry) \
    macro(setIterationEntryKey) \
    macro(setPrototypeDirect) \
    macro(setPrototypeDirectOrThrow) \
    macro(regExpBuiltinExec) \
    macro(regExpProtoFlagsGetter) \
    macro(regExpProtoHasIndicesGetter) \
    macro(regExpProtoGlobalGetter) \
    macro(regExpProtoIgnoreCaseGetter) \
    macro(regExpProtoMultilineGetter) \
    macro(regExpProtoSourceGetter) \
    macro(regExpProtoStickyGetter) \
    macro(regExpProtoDotAllGetter) \
    macro(regExpProtoUnicodeGetter) \
    macro(regExpProtoUnicodeSetsGetter) \
    macro(regExpPrototypeSymbolMatch) \
    macro(regExpPrototypeSymbolMatchAll) \
    macro(regExpPrototypeSymbolReplace) \
    macro(regExpSearchFast) \
    macro(stringIncludesInternal) \
    macro(stringIndexOfInternal) \
    macro(stringSubstring) \
    macro(handleNegativeProxyHasTrapResult) \
    macro(handlePositiveProxySetTrapResult) \
    macro(handleProxyGetTrapResult) \
    macro(importModule) \
    macro(moduleFetchFailureKind) \
    macro(moduleFailureModuleRecord) \
    macro(moduleFailureModuleKey) \
    macro(moduleFailureModuleType) \
    macro(moduleFailureKind) \
    macro(copyDataProperties) \
    macro(cloneObject) \
    macro(meta) \
    macro(moduleLoader) \
    macro(instanceFieldInitializer) \
    macro(privateBrand) \
    macro(privateClassBrand) \
    macro(hasOwnPropertyFunction) \
    macro(functionProtoToString) \
    macro(reflectConstructFunction) \
    macro(createPrivateSymbol) \
    macro(entries) \
    macro(emptyPropertyNameEnumerator) \
    macro(sentinelString) \
    macro(orderedHashTableSentinel) \
    macro(createRemoteFunction) \
    macro(isRemoteFunction) \
    macro(arrayFromFastWithoutMapFn) \
    macro(jsonParse) \
    macro(jsonStringify) \
    macro(String) \
    macro(substr) \
    macro(endsWith) \
    macro(getOwnPropertyDescriptor) \
    macro(getOwnPropertyNames) \
    macro(getOwnPropertySymbols) \
    macro(hasOwn) \
    macro(indexOf) \
    macro(pop) \
    macro(asyncContext) \
    macro(wrapForValidIteratorCreate) \
    macro(asyncFromSyncIteratorCreate) \
    macro(regExpStringIteratorCreate) \
    macro(iteratorHelperCreate) \
    macro(ownKeys) \
    macro(includes) \
    macro(ReferenceError) \
    macro(SuppressedError) \
    macro(DisposableStack) \
    macro(AsyncDisposableStack) \
    macro(enqueueJob) \
    macro(resizeAsyncFunctionGenerator) \


#define JSC_PRIVATE_NAMES_WITHOUT_BUILTIN_PUBLIC_NAME(macro) \
    macro(dollarVM) \
    macro(polyProto) \
    macro(stack)

namespace Symbols {
#define DECLARE_BUILTIN_STATIC_SYMBOLS(name) extern JS_EXPORT_PRIVATE SymbolImpl::StaticSymbolImpl name##Symbol;
JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(DECLARE_BUILTIN_STATIC_SYMBOLS)
#undef DECLARE_BUILTIN_STATIC_SYMBOLS

#define DECLARE_BUILTIN_PRIVATE_NAMES(name) extern JS_EXPORT_PRIVATE SymbolImpl::StaticSymbolImpl name##PrivateName;
JSC_FOREACH_BUILTIN_FUNCTION_NAME(DECLARE_BUILTIN_PRIVATE_NAMES)
JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(DECLARE_BUILTIN_PRIVATE_NAMES)
#undef DECLARE_BUILTIN_PRIVATE_NAMES

extern JS_EXPORT_PRIVATE SymbolImpl::StaticSymbolImpl dollarVMPrivateName;
extern JS_EXPORT_PRIVATE SymbolImpl::StaticSymbolImpl polyProtoPrivateName;
extern JS_EXPORT_PRIVATE SymbolImpl::StaticSymbolImpl stackPrivateName;

#define DECLARE_SYMBOL_INDEX(name) name##Index,
enum class WellKnownSymbolIndex : unsigned {
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(DECLARE_SYMBOL_INDEX)
    Count
};

enum class PrivateNameIndex : unsigned {
    JSC_FOREACH_BUILTIN_FUNCTION_NAME(DECLARE_SYMBOL_INDEX)
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(DECLARE_SYMBOL_INDEX)
    JSC_PRIVATE_NAMES_WITHOUT_BUILTIN_PUBLIC_NAME(DECLARE_SYMBOL_INDEX)
    Count
};
#undef DECLARE_SYMBOL_INDEX

extern JS_EXPORT_PRIVATE const std::array<StaticSymbolIdentifier, static_cast<unsigned>(WellKnownSymbolIndex::Count)> wellKnownSymbolIdentifiers;
extern JS_EXPORT_PRIVATE const std::array<StaticSymbolIdentifier, static_cast<unsigned>(PrivateNameIndex::Count)> privateNameIdentifiers;
}

namespace Identifiers {

#define DEFINE_WELL_KNOWN_SYMBOL_IDENTIFIER(name) \
    inline const Identifier& name##Symbol() { return Identifier::fromStaticSymbol(std::get<static_cast<unsigned>(Symbols::WellKnownSymbolIndex::name##Index)>(Symbols::wellKnownSymbolIdentifiers)); }
JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(DEFINE_WELL_KNOWN_SYMBOL_IDENTIFIER)
#undef DEFINE_WELL_KNOWN_SYMBOL_IDENTIFIER

#define DEFINE_PRIVATE_NAME_IDENTIFIER(name) \
    inline const Identifier& name##PrivateName() { return Identifier::fromStaticSymbol(std::get<static_cast<unsigned>(Symbols::PrivateNameIndex::name##Index)>(Symbols::privateNameIdentifiers)); }
JSC_FOREACH_BUILTIN_FUNCTION_NAME(DEFINE_PRIVATE_NAME_IDENTIFIER)
JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(DEFINE_PRIVATE_NAME_IDENTIFIER)
JSC_PRIVATE_NAMES_WITHOUT_BUILTIN_PUBLIC_NAME(DEFINE_PRIVATE_NAME_IDENTIFIER)
#undef DEFINE_PRIVATE_NAME_IDENTIFIER

} // namespace Identifiers

class BuiltinNames {
    WTF_MAKE_NONCOPYABLE(BuiltinNames);
    WTF_MAKE_TZONE_ALLOCATED(BuiltinNames);
    
public:
    using PrivateNameSet = MemoryCompactLookupOnlyRobinHoodHashSet<String>;
    using WellKnownSymbolMap = MemoryCompactLookupOnlyRobinHoodHashMap<String, SymbolImpl*>;

    BuiltinNames();
    JS_EXPORT_PRIVATE static const BuiltinNames& singleton();

    // FIXME: Move WebCore's builtin private names into JSC so they live in m_privateNameSet.
#if USE(BUN_JSC_ADDITIONS)
    // The set and the map are filled at the first call of one of these two, which is the first lookup of a name by its
    // text. The parse of a builtin looks names up, and so does the load of an image that lists a private name. A script
    // that runs no builtin written in JavaScript, and an image that lists no private name, never fill them.
    const PrivateNameSet& privateNameSet() const LIFETIME_BOUND
    {
        if (!hasFilledSets()) [[unlikely]]
            fillSets();
        return m_privateNameSet;
    }
    const WellKnownSymbolMap& wellKnownSymbolsMap() const LIFETIME_BOUND
    {
        if (!hasFilledSets()) [[unlikely]]
            fillSets();
        return m_wellKnownSymbolsMap;
    }
    bool hasFilledSets() const { return m_hasFilledSets.load(std::memory_order_acquire); }

    // The set of the host's private names (VM::setExternalPrivateNameSet()) gets its names in the same fill, or here
    // when the fill is over. The set has room for them already: the fill allocates nothing. One host registers, once,
    // before it gives the set to a VM.
    JS_EXPORT_PRIVATE void registerExternalNames(PrivateNameSet&, std::span<SymbolImpl::StaticSymbolImpl* const>) const;
#else
    const PrivateNameSet& privateNameSet() const LIFETIME_BOUND { return m_privateNameSet; }
    const WellKnownSymbolMap& wellKnownSymbolsMap() const LIFETIME_BOUND { return m_wellKnownSymbolsMap; }
#endif
    JS_EXPORT_PRIVATE static PrivateSymbolImpl* lookUpPrivateName(const PrivateNameSet&, const String&);
    static PrivateSymbolImpl* lookUpPrivateName(const PrivateNameSet&, std::span<const Latin1Character>);
    static PrivateSymbolImpl* lookUpPrivateName(const PrivateNameSet&, std::span<const char16_t>);

    SymbolImpl* lookUpWellKnownSymbol(const Identifier&) const;
    JS_EXPORT_PRIVATE SymbolImpl* lookUpWellKnownSymbol(const String&) const;
    SymbolImpl* lookUpWellKnownSymbol(std::span<const Latin1Character>) const;
    SymbolImpl* lookUpWellKnownSymbol(std::span<const char16_t>) const;

    static void checkPublicToPrivateMapConsistency(const PrivateNameSet&, UniquedStringImpl* privateName);
    void appendExternalName(PrivateNameSet&, const Identifier& publicName, const Identifier& privateName) const;

    JSC_FOREACH_BUILTIN_FUNCTION_NAME(DECLARE_BUILTIN_IDENTIFIER_ACCESSOR_IN_JSC)
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(DECLARE_BUILTIN_IDENTIFIER_ACCESSOR_IN_JSC)
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(DECLARE_BUILTIN_SYMBOL_ACCESSOR)
    JSC_FOREACH_BUILTIN_OVERRIDDEN_NAME(DECLARE_BUILTIN_OVERRIDDEN_NAME_ACCESSOR_IN_JSC)
    const JSC::Identifier& dollarVMPublicName() const { return Identifiers::dollarVMAtom(); }
    const JSC::Identifier& dollarVMPrivateName() const { return Identifiers::dollarVMPrivateName(); }
    const JSC::Identifier& polyProtoName() const { return Identifiers::polyProtoPrivateName(); }
    const JSC::Identifier& stackPrivateName() const { return Identifiers::stackPrivateName(); }

private:
#if USE(BUN_JSC_ADDITIONS)
    JS_EXPORT_PRIVATE void fillSets() const;
    void fillExternalSet() const WTF_REQUIRES_LOCK(m_fillLock);

    mutable PrivateNameSet m_privateNameSet;
    mutable WellKnownSymbolMap m_wellKnownSymbolsMap;
    mutable std::atomic<bool> m_hasFilledSets { false };
    mutable Lock m_fillLock;
    mutable PrivateNameSet* m_externalSet WTF_GUARDED_BY_LOCK(m_fillLock) { nullptr };
    mutable std::span<SymbolImpl::StaticSymbolImpl* const> m_externalNames WTF_GUARDED_BY_LOCK(m_fillLock);
#else
    PrivateNameSet m_privateNameSet;
    WellKnownSymbolMap m_wellKnownSymbolsMap;
#endif
};

inline SymbolImpl* BuiltinNames::lookUpWellKnownSymbol(const Identifier& ident) const
{
    return lookUpWellKnownSymbol(ident.impl());
}

inline void BuiltinNames::checkPublicToPrivateMapConsistency(const PrivateNameSet& set, UniquedStringImpl* privateName)
{
#if ASSERT_ENABLED
#ifndef BUN_SKIP_FAILING_ASSERTIONS
    ASSERT(!set.contains(String(privateName)));
    ASSERT(privateName->isSymbol());
    ASSERT(static_cast<SymbolImpl*>(privateName)->isPrivate());
#else
    UNUSED_PARAM(set);
    UNUSED_PARAM(privateName);
#endif
#else
    UNUSED_PARAM(set);
    UNUSED_PARAM(privateName);
#endif
}

inline void BuiltinNames::appendExternalName(PrivateNameSet& externalSet, const Identifier& publicName, const Identifier& privateName) const
{
    #ifndef BUN_SKIP_FAILING_ASSERTIONS
    ASSERT_UNUSED(publicName, String(publicName.impl()) == String(privateName.impl()));
    #else
    UNUSED_PARAM(publicName);
    #endif
    checkPublicToPrivateMapConsistency(m_privateNameSet, privateName.impl());
    checkPublicToPrivateMapConsistency(externalSet, privateName.impl());
    externalSet.add(privateName.impl());
}

} // namespace JSC
