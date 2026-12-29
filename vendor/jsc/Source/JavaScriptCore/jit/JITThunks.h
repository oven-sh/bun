/*
 * Copyright (C) 2012-2023 Apple Inc. All rights reserved.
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

#include <wtf/Platform.h>

#if ENABLE(JIT)

#include "CallData.h"
#include "ImplementationVisibility.h"
#include "Intrinsic.h"
#include "MacroAssemblerCodeRef.h"
#include "SlowPathFunction.h"
#include "ThunkGenerator.h"
#include "Weak.h"
#include "WeakHandleOwner.h"
#include <tuple>
#include <wtf/Atomics.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/Hasher.h>
#include <wtf/Lock.h>
#include <wtf/PackedRefPtr.h>
#include <wtf/RecursiveLockAdapter.h>
#include <wtf/TZoneMalloc.h>

namespace JSC {
namespace DOMJIT {
class Signature;
}

class VM;
class NativeExecutable;

// Thunks whose generated code does not depend on the VM. They are generated once per process and
// shared by every VM. Their generators deliberately take no VM, so that a generator that starts
// needing VM state fails to compile here instead of silently baking one VM's state into code that
// another VM runs. The eager ones are generated when the first VM is created.
#define JSC_FOR_EACH_VM_INDEPENDENT_EAGER_COMMON_THUNK(macro) \
    macro(PolymorphicThunk, polymorphicThunk) \
    macro(PolymorphicThunkForClosure, polymorphicThunkForClosure) \
    macro(PolymorphicTopTierThunk, polymorphicTopTierThunk) \
    macro(PolymorphicTopTierThunkForClosure, polymorphicTopTierThunkForClosure) \
    macro(ReturnFromBaseline, returnFromBaselineGenerator) \
    macro(GetByIdLoadOwnPropertyHandler, getByIdLoadOwnPropertyHandler) \
    macro(GetByIdLoadPrototypePropertyHandler, getByIdLoadPrototypePropertyHandler) \
    macro(GetByIdMissHandler, getByIdMissHandler) \
    macro(GetByIdGetterHandler, getByIdGetterHandler) \
    macro(GetByIdProxyObjectLoadHandler, getByIdProxyObjectLoadHandler) \
    macro(GetByIdModuleNamespaceLoadHandler, getByIdModuleNamespaceLoadHandler) \
    macro(PutByIdReplaceHandler, putByIdReplaceHandler) \
    macro(PutByIdStrictSetterHandler, putByIdStrictSetterHandler) \
    macro(PutByIdSloppySetterHandler, putByIdSloppySetterHandler) \
    macro(InByIdHitHandler, inByIdHitHandler) \
    macro(InByIdMissHandler, inByIdMissHandler) \
    macro(DeleteByIdDeleteHandler, deleteByIdDeleteHandler) \
    macro(DeleteByIdDeleteNonConfigurableHandler, deleteByIdDeleteNonConfigurableHandler) \
    macro(DeleteByIdDeleteMissHandler, deleteByIdDeleteMissHandler) \
    macro(InstanceOfHitHandler, instanceOfHitHandler) \
    macro(InstanceOfMissHandler, instanceOfMissHandler) \
    macro(GetByValWithStringLoadOwnPropertyHandler, getByValWithStringLoadOwnPropertyHandler) \
    macro(GetByValWithStringLoadPrototypePropertyHandler, getByValWithStringLoadPrototypePropertyHandler) \
    macro(GetByValWithStringMissHandler, getByValWithStringMissHandler) \
    macro(GetByValWithStringGetterHandler, getByValWithStringGetterHandler) \
    macro(GetByValWithSymbolLoadOwnPropertyHandler, getByValWithSymbolLoadOwnPropertyHandler) \
    macro(GetByValWithSymbolLoadPrototypePropertyHandler, getByValWithSymbolLoadPrototypePropertyHandler) \
    macro(GetByValWithSymbolMissHandler, getByValWithSymbolMissHandler) \
    macro(GetByValWithSymbolGetterHandler, getByValWithSymbolGetterHandler) \
    macro(PutByValWithStringReplaceHandler, putByValWithStringReplaceHandler) \
    macro(PutByValWithStringStrictSetterHandler, putByValWithStringStrictSetterHandler) \
    macro(PutByValWithStringSloppySetterHandler, putByValWithStringSloppySetterHandler) \
    macro(PutByValWithSymbolReplaceHandler, putByValWithSymbolReplaceHandler) \
    macro(PutByValWithSymbolStrictSetterHandler, putByValWithSymbolStrictSetterHandler) \
    macro(PutByValWithSymbolSloppySetterHandler, putByValWithSymbolSloppySetterHandler) \
    macro(InByValWithStringHitHandler, inByValWithStringHitHandler) \
    macro(InByValWithStringMissHandler, inByValWithStringMissHandler) \
    macro(InByValWithSymbolHitHandler, inByValWithSymbolHitHandler) \
    macro(InByValWithSymbolMissHandler, inByValWithSymbolMissHandler) \
    macro(DeleteByValWithStringDeleteHandler, deleteByValWithStringDeleteHandler) \
    macro(DeleteByValWithStringDeleteNonConfigurableHandler, deleteByValWithStringDeleteNonConfigurableHandler) \
    macro(DeleteByValWithStringDeleteMissHandler, deleteByValWithStringDeleteMissHandler) \
    macro(DeleteByValWithSymbolDeleteHandler, deleteByValWithSymbolDeleteHandler) \
    macro(DeleteByValWithSymbolDeleteNonConfigurableHandler, deleteByValWithSymbolDeleteNonConfigurableHandler) \
    macro(DeleteByValWithSymbolDeleteMissHandler, deleteByValWithSymbolDeleteMissHandler) \
    macro(CheckPrivateBrandHandler, checkPrivateBrandHandler) \
    macro(SetPrivateBrandHandler, setPrivateBrandHandler) \
    macro(GetByValWithUndefinedKeyLoadOwnPropertyHandler, getByValWithUndefinedKeyLoadOwnPropertyHandler) \
    macro(GetByValWithUndefinedKeyLoadPrototypePropertyHandler, getByValWithUndefinedKeyLoadPrototypePropertyHandler) \
    macro(GetByValWithUndefinedKeyMissHandler, getByValWithUndefinedKeyMissHandler) \
    macro(GetByValWithNullKeyLoadOwnPropertyHandler, getByValWithNullKeyLoadOwnPropertyHandler) \
    macro(GetByValWithNullKeyLoadPrototypePropertyHandler, getByValWithNullKeyLoadPrototypePropertyHandler) \
    macro(GetByValWithNullKeyMissHandler, getByValWithNullKeyMissHandler) \
    macro(GetByValWithTrueKeyLoadOwnPropertyHandler, getByValWithTrueKeyLoadOwnPropertyHandler) \
    macro(GetByValWithTrueKeyLoadPrototypePropertyHandler, getByValWithTrueKeyLoadPrototypePropertyHandler) \
    macro(GetByValWithTrueKeyMissHandler, getByValWithTrueKeyMissHandler) \
    macro(GetByValWithFalseKeyLoadOwnPropertyHandler, getByValWithFalseKeyLoadOwnPropertyHandler) \
    macro(GetByValWithFalseKeyLoadPrototypePropertyHandler, getByValWithFalseKeyLoadPrototypePropertyHandler) \
    macro(GetByValWithFalseKeyMissHandler, getByValWithFalseKeyMissHandler) \
    macro(PutByValWithUndefinedKeyReplaceHandler, putByValWithUndefinedKeyReplaceHandler) \
    macro(PutByValWithNullKeyReplaceHandler, putByValWithNullKeyReplaceHandler) \
    macro(PutByValWithTrueKeyReplaceHandler, putByValWithTrueKeyReplaceHandler) \
    macro(PutByValWithFalseKeyReplaceHandler, putByValWithFalseKeyReplaceHandler) \

// VM-independent thunks generated on first use by any VM. Like the VM-dependent lazy thunks below,
// they are only ever requested while compiling an inline cache.
#define JSC_FOR_EACH_VM_INDEPENDENT_LAZY_COMMON_THUNK(macro) \
    macro(GetByValIndexedInt32LoadHandler, getByValIndexedInt32LoadHandler) \
    macro(GetByValIndexedDoubleLoadHandler, getByValIndexedDoubleLoadHandler) \
    macro(GetByValIndexedContiguousLoadHandler, getByValIndexedContiguousLoadHandler) \
    macro(GetByValIndexedArrayStorageLoadHandler, getByValIndexedArrayStorageLoadHandler) \
    macro(GetByValIndexedScopedArgumentsLoadHandler, getByValIndexedScopedArgumentsLoadHandler) \
    macro(GetByValIndexedDirectArgumentsLoadHandler, getByValIndexedDirectArgumentsLoadHandler) \
    macro(GetByValIndexedTypedArrayInt8LoadHandler, getByValIndexedTypedArrayInt8LoadHandler) \
    macro(GetByValIndexedTypedArrayUint8LoadHandler, getByValIndexedTypedArrayUint8LoadHandler) \
    macro(GetByValIndexedTypedArrayUint8ClampedLoadHandler, getByValIndexedTypedArrayUint8ClampedLoadHandler) \
    macro(GetByValIndexedTypedArrayInt16LoadHandler, getByValIndexedTypedArrayInt16LoadHandler) \
    macro(GetByValIndexedTypedArrayUint16LoadHandler, getByValIndexedTypedArrayUint16LoadHandler) \
    macro(GetByValIndexedTypedArrayInt32LoadHandler, getByValIndexedTypedArrayInt32LoadHandler) \
    macro(GetByValIndexedTypedArrayUint32LoadHandler, getByValIndexedTypedArrayUint32LoadHandler) \
    macro(GetByValIndexedTypedArrayFloat16LoadHandler, getByValIndexedTypedArrayFloat16LoadHandler) \
    macro(GetByValIndexedTypedArrayFloat32LoadHandler, getByValIndexedTypedArrayFloat32LoadHandler) \
    macro(GetByValIndexedTypedArrayFloat64LoadHandler, getByValIndexedTypedArrayFloat64LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayInt8LoadHandler, getByValIndexedResizableTypedArrayInt8LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayUint8LoadHandler, getByValIndexedResizableTypedArrayUint8LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayUint8ClampedLoadHandler, getByValIndexedResizableTypedArrayUint8ClampedLoadHandler) \
    macro(GetByValIndexedResizableTypedArrayInt16LoadHandler, getByValIndexedResizableTypedArrayInt16LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayUint16LoadHandler, getByValIndexedResizableTypedArrayUint16LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayInt32LoadHandler, getByValIndexedResizableTypedArrayInt32LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayUint32LoadHandler, getByValIndexedResizableTypedArrayUint32LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayFloat16LoadHandler, getByValIndexedResizableTypedArrayFloat16LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayFloat32LoadHandler, getByValIndexedResizableTypedArrayFloat32LoadHandler) \
    macro(GetByValIndexedResizableTypedArrayFloat64LoadHandler, getByValIndexedResizableTypedArrayFloat64LoadHandler) \
    macro(InByValIndexedInt32InHitHandler, inByValIndexedInt32InHitHandler) \
    macro(InByValIndexedDoubleInHitHandler, inByValIndexedDoubleInHitHandler) \
    macro(InByValIndexedContiguousInHitHandler, inByValIndexedContiguousInHitHandler) \
    macro(InByValIndexedArrayStorageInHitHandler, inByValIndexedArrayStorageInHitHandler) \
    macro(InByValIndexedScopedArgumentsInHitHandler, inByValIndexedScopedArgumentsInHitHandler) \
    macro(InByValIndexedDirectArgumentsInHitHandler, inByValIndexedDirectArgumentsInHitHandler) \
    macro(InByValIndexedStringInHitHandler, inByValIndexedStringInHitHandler) \
    macro(InByValIndexedTypedArrayInt8InHandler, inByValIndexedTypedArrayInt8InHandler) \
    macro(InByValIndexedTypedArrayUint8InHandler, inByValIndexedTypedArrayUint8InHandler) \
    macro(InByValIndexedTypedArrayUint8ClampedInHandler, inByValIndexedTypedArrayUint8ClampedInHandler) \
    macro(InByValIndexedTypedArrayInt16InHandler, inByValIndexedTypedArrayInt16InHandler) \
    macro(InByValIndexedTypedArrayUint16InHandler, inByValIndexedTypedArrayUint16InHandler) \
    macro(InByValIndexedTypedArrayInt32InHandler, inByValIndexedTypedArrayInt32InHandler) \
    macro(InByValIndexedTypedArrayUint32InHandler, inByValIndexedTypedArrayUint32InHandler) \
    macro(InByValIndexedTypedArrayFloat16InHandler, inByValIndexedTypedArrayFloat16InHandler) \
    macro(InByValIndexedTypedArrayFloat32InHandler, inByValIndexedTypedArrayFloat32InHandler) \
    macro(InByValIndexedTypedArrayFloat64InHandler, inByValIndexedTypedArrayFloat64InHandler) \
    macro(InByValIndexedResizableTypedArrayInt8InHandler, inByValIndexedResizableTypedArrayInt8InHandler) \
    macro(InByValIndexedResizableTypedArrayUint8InHandler, inByValIndexedResizableTypedArrayUint8InHandler) \
    macro(InByValIndexedResizableTypedArrayUint8ClampedInHandler, inByValIndexedResizableTypedArrayUint8ClampedInHandler) \
    macro(InByValIndexedResizableTypedArrayInt16InHandler, inByValIndexedResizableTypedArrayInt16InHandler) \
    macro(InByValIndexedResizableTypedArrayUint16InHandler, inByValIndexedResizableTypedArrayUint16InHandler) \
    macro(InByValIndexedResizableTypedArrayInt32InHandler, inByValIndexedResizableTypedArrayInt32InHandler) \
    macro(InByValIndexedResizableTypedArrayUint32InHandler, inByValIndexedResizableTypedArrayUint32InHandler) \
    macro(InByValIndexedResizableTypedArrayFloat16InHandler, inByValIndexedResizableTypedArrayFloat16InHandler) \
    macro(InByValIndexedResizableTypedArrayFloat32InHandler, inByValIndexedResizableTypedArrayFloat32InHandler) \
    macro(InByValIndexedResizableTypedArrayFloat64InHandler, inByValIndexedResizableTypedArrayFloat64InHandler) \
    macro(PutByValIndexedInt32StoreHandler, putByValIndexedInt32StoreHandler) \
    macro(PutByValIndexedDoubleStoreHandler, putByValIndexedDoubleStoreHandler) \
    macro(PutByValIndexedContiguousStoreHandler, putByValIndexedContiguousStoreHandler) \
    macro(PutByValIndexedArrayStorageStoreHandler, putByValIndexedArrayStorageStoreHandler) \
    macro(PutByValIndexedTypedArrayInt8StoreHandler, putByValIndexedTypedArrayInt8StoreHandler) \
    macro(PutByValIndexedTypedArrayUint8StoreHandler, putByValIndexedTypedArrayUint8StoreHandler) \
    macro(PutByValIndexedTypedArrayUint8ClampedStoreHandler, putByValIndexedTypedArrayUint8ClampedStoreHandler) \
    macro(PutByValIndexedTypedArrayInt16StoreHandler, putByValIndexedTypedArrayInt16StoreHandler) \
    macro(PutByValIndexedTypedArrayUint16StoreHandler, putByValIndexedTypedArrayUint16StoreHandler) \
    macro(PutByValIndexedTypedArrayInt32StoreHandler, putByValIndexedTypedArrayInt32StoreHandler) \
    macro(PutByValIndexedTypedArrayUint32StoreHandler, putByValIndexedTypedArrayUint32StoreHandler) \
    macro(PutByValIndexedTypedArrayFloat16StoreHandler, putByValIndexedTypedArrayFloat16StoreHandler) \
    macro(PutByValIndexedTypedArrayFloat32StoreHandler, putByValIndexedTypedArrayFloat32StoreHandler) \
    macro(PutByValIndexedTypedArrayFloat64StoreHandler, putByValIndexedTypedArrayFloat64StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayInt8StoreHandler, putByValIndexedResizableTypedArrayInt8StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayUint8StoreHandler, putByValIndexedResizableTypedArrayUint8StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayUint8ClampedStoreHandler, putByValIndexedResizableTypedArrayUint8ClampedStoreHandler) \
    macro(PutByValIndexedResizableTypedArrayInt16StoreHandler, putByValIndexedResizableTypedArrayInt16StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayUint16StoreHandler, putByValIndexedResizableTypedArrayUint16StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayInt32StoreHandler, putByValIndexedResizableTypedArrayInt32StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayUint32StoreHandler, putByValIndexedResizableTypedArrayUint32StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayFloat16StoreHandler, putByValIndexedResizableTypedArrayFloat16StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayFloat32StoreHandler, putByValIndexedResizableTypedArrayFloat32StoreHandler) \
    macro(PutByValIndexedResizableTypedArrayFloat64StoreHandler, putByValIndexedResizableTypedArrayFloat64StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayInt8StoreHandler, putByValDirectIndexedTypedArrayInt8StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayUint8StoreHandler, putByValDirectIndexedTypedArrayUint8StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayUint8ClampedStoreHandler, putByValDirectIndexedTypedArrayUint8ClampedStoreHandler) \
    macro(PutByValDirectIndexedTypedArrayInt16StoreHandler, putByValDirectIndexedTypedArrayInt16StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayUint16StoreHandler, putByValDirectIndexedTypedArrayUint16StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayInt32StoreHandler, putByValDirectIndexedTypedArrayInt32StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayUint32StoreHandler, putByValDirectIndexedTypedArrayUint32StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayFloat16StoreHandler, putByValDirectIndexedTypedArrayFloat16StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayFloat32StoreHandler, putByValDirectIndexedTypedArrayFloat32StoreHandler) \
    macro(PutByValDirectIndexedTypedArrayFloat64StoreHandler, putByValDirectIndexedTypedArrayFloat64StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayInt8StoreHandler, putByValDirectIndexedResizableTypedArrayInt8StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayUint8StoreHandler, putByValDirectIndexedResizableTypedArrayUint8StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayUint8ClampedStoreHandler, putByValDirectIndexedResizableTypedArrayUint8ClampedStoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayInt16StoreHandler, putByValDirectIndexedResizableTypedArrayInt16StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayUint16StoreHandler, putByValDirectIndexedResizableTypedArrayUint16StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayInt32StoreHandler, putByValDirectIndexedResizableTypedArrayInt32StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayUint32StoreHandler, putByValDirectIndexedResizableTypedArrayUint32StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayFloat16StoreHandler, putByValDirectIndexedResizableTypedArrayFloat16StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayFloat32StoreHandler, putByValDirectIndexedResizableTypedArrayFloat32StoreHandler) \
    macro(PutByValDirectIndexedResizableTypedArrayFloat64StoreHandler, putByValDirectIndexedResizableTypedArrayFloat64StoreHandler) \
    macro(DeleteByValIndexedInt32DeleteHandler, deleteByValIndexedInt32DeleteHandler) \
    macro(DeleteByValIndexedDoubleDeleteHandler, deleteByValIndexedDoubleDeleteHandler) \
    macro(DeleteByValIndexedContiguousDeleteHandler, deleteByValIndexedContiguousDeleteHandler) \
    macro(GetByIdArrayLengthHandler, getByIdArrayLengthHandler) \
    macro(GetByIdStringLengthHandler, getByIdStringLengthHandler) \
    macro(GetByIdDirectArgumentsLengthHandler, getByIdDirectArgumentsLengthHandler) \
    macro(GetByIdScopedArgumentsLengthHandler, getByIdScopedArgumentsLengthHandler) \
    macro(GetByIdRegExpLastIndexLoadHandler, getByIdRegExpLastIndexLoadHandler) \
    macro(PutByIdArrayLengthStoreHandler, putByIdArrayLengthStoreHandler) \
    macro(PutByIdRegExpLastIndexStoreHandler, putByIdRegExpLastIndexStoreHandler) \
    macro(GetByValIndexedProxyObjectLoadHandler, getByValIndexedProxyObjectLoadHandler) \
    macro(InByValIndexedProxyObjectInHandler, inByValIndexedProxyObjectInHandler) \
    macro(PutByValIndexedProxyObjectStrictStoreHandler, putByValIndexedProxyObjectStrictStoreHandler) \
    macro(PutByValIndexedProxyObjectSloppyStoreHandler, putByValIndexedProxyObjectSloppyStoreHandler) \
    macro(InstanceOfMegamorphicHandler, instanceOfMegamorphicHandler) \

#define JSC_FOR_EACH_VM_INDEPENDENT_COMMON_THUNK(macro) \
    JSC_FOR_EACH_VM_INDEPENDENT_EAGER_COMMON_THUNK(macro) \
    JSC_FOR_EACH_VM_INDEPENDENT_LAZY_COMMON_THUNK(macro)

// VM-dependent thunks that must exist before any code runs, because they are requested from
// contexts that cannot take a lock. In particular CallLinkInfo::reconcileWeakReferencesAtGCEnd
// runs during GC with the JIT worklist threads suspended, and reaches getCTIVirtualCall; if a
// suspended compiler thread held the lock, taking it here would deadlock.
#define JSC_FOR_EACH_VM_DEPENDENT_EAGER_COMMON_THUNK(macro) \
    macro(HandleException, handleExceptionGenerator) \
    macro(CheckException, checkExceptionGenerator) \
    macro(NativeCall, nativeCallGenerator) \
    macro(NativeConstruct, nativeConstructGenerator) \
    macro(NativeTailCall, nativeTailCallGenerator) \
    macro(NativeTailCallWithoutSavedTags, nativeTailCallWithoutSavedTagsGenerator) \
    macro(InternalFunctionCall, internalFunctionCallGenerator) \
    macro(InternalFunctionConstruct, internalFunctionConstructGenerator) \
    macro(ThrowExceptionFromCall, throwExceptionFromCallGenerator) \
    macro(ThrowExceptionFromCallSlowPath, throwExceptionFromCallSlowPathGenerator) \
    macro(ThrowStackOverflowAtPrologue, throwStackOverflowAtPrologueGenerator) \
    macro(ThrowOutOfMemoryError, throwOutOfMemoryErrorGenerator) \
    macro(VirtualThunkForRegularCall, virtualThunkForRegularCall) \
    macro(VirtualThunkForTailCall, virtualThunkForTailCall) \
    macro(VirtualThunkForConstruct, virtualThunkForConstruct) \

// VM-dependent thunks generated on first use. These are only ever requested while compiling an
// inline cache, where taking a lock is safe, and a short-lived VM never pays for the ones it does
// not use.
#define JSC_FOR_EACH_VM_DEPENDENT_LAZY_COMMON_THUNK(macro) \
    macro(GetByIdCustomAccessorHandler, getByIdCustomAccessorHandler) \
    macro(GetByIdCustomValueHandler, getByIdCustomValueHandler) \
    macro(GetByIdMegamorphicGetterHandler, getByIdMegamorphicGetterHandler) \
    macro(PutByIdTransitionNonAllocatingHandler, putByIdTransitionNonAllocatingHandler) \
    macro(PutByIdTransitionNewlyAllocatingHandler, putByIdTransitionNewlyAllocatingHandler) \
    macro(PutByIdTransitionReallocatingHandler, putByIdTransitionReallocatingHandler) \
    macro(PutByIdTransitionReallocatingOutOfLineHandler, putByIdTransitionReallocatingOutOfLineHandler) \
    macro(PutByIdCustomAccessorHandler, putByIdCustomAccessorHandler) \
    macro(PutByIdCustomValueHandler, putByIdCustomValueHandler) \
    macro(GetByValWithStringCustomAccessorHandler, getByValWithStringCustomAccessorHandler) \
    macro(GetByValWithStringCustomValueHandler, getByValWithStringCustomValueHandler) \
    macro(GetByValWithSymbolCustomAccessorHandler, getByValWithSymbolCustomAccessorHandler) \
    macro(GetByValWithSymbolCustomValueHandler, getByValWithSymbolCustomValueHandler) \
    macro(PutByValWithStringTransitionNonAllocatingHandler, putByValWithStringTransitionNonAllocatingHandler) \
    macro(PutByValWithStringTransitionNewlyAllocatingHandler, putByValWithStringTransitionNewlyAllocatingHandler) \
    macro(PutByValWithStringTransitionReallocatingHandler, putByValWithStringTransitionReallocatingHandler) \
    macro(PutByValWithStringTransitionReallocatingOutOfLineHandler, putByValWithStringTransitionReallocatingOutOfLineHandler) \
    macro(PutByValWithStringCustomAccessorHandler, putByValWithStringCustomAccessorHandler) \
    macro(PutByValWithStringCustomValueHandler, putByValWithStringCustomValueHandler) \
    macro(PutByValWithSymbolTransitionNonAllocatingHandler, putByValWithSymbolTransitionNonAllocatingHandler) \
    macro(PutByValWithSymbolTransitionNewlyAllocatingHandler, putByValWithSymbolTransitionNewlyAllocatingHandler) \
    macro(PutByValWithSymbolTransitionReallocatingHandler, putByValWithSymbolTransitionReallocatingHandler) \
    macro(PutByValWithSymbolTransitionReallocatingOutOfLineHandler, putByValWithSymbolTransitionReallocatingOutOfLineHandler) \
    macro(PutByValWithSymbolCustomAccessorHandler, putByValWithSymbolCustomAccessorHandler) \
    macro(PutByValWithSymbolCustomValueHandler, putByValWithSymbolCustomValueHandler) \
    macro(PutByValWithUndefinedKeyTransitionNonAllocatingHandler, putByValWithUndefinedKeyTransitionNonAllocatingHandler) \
    macro(PutByValWithUndefinedKeyTransitionNewlyAllocatingHandler, putByValWithUndefinedKeyTransitionNewlyAllocatingHandler) \
    macro(PutByValWithUndefinedKeyTransitionReallocatingHandler, putByValWithUndefinedKeyTransitionReallocatingHandler) \
    macro(PutByValWithUndefinedKeyTransitionReallocatingOutOfLineHandler, putByValWithUndefinedKeyTransitionReallocatingOutOfLineHandler) \
    macro(PutByValWithNullKeyTransitionNonAllocatingHandler, putByValWithNullKeyTransitionNonAllocatingHandler) \
    macro(PutByValWithNullKeyTransitionNewlyAllocatingHandler, putByValWithNullKeyTransitionNewlyAllocatingHandler) \
    macro(PutByValWithNullKeyTransitionReallocatingHandler, putByValWithNullKeyTransitionReallocatingHandler) \
    macro(PutByValWithNullKeyTransitionReallocatingOutOfLineHandler, putByValWithNullKeyTransitionReallocatingOutOfLineHandler) \
    macro(PutByValWithTrueKeyTransitionNonAllocatingHandler, putByValWithTrueKeyTransitionNonAllocatingHandler) \
    macro(PutByValWithTrueKeyTransitionNewlyAllocatingHandler, putByValWithTrueKeyTransitionNewlyAllocatingHandler) \
    macro(PutByValWithTrueKeyTransitionReallocatingHandler, putByValWithTrueKeyTransitionReallocatingHandler) \
    macro(PutByValWithTrueKeyTransitionReallocatingOutOfLineHandler, putByValWithTrueKeyTransitionReallocatingOutOfLineHandler) \
    macro(PutByValWithFalseKeyTransitionNonAllocatingHandler, putByValWithFalseKeyTransitionNonAllocatingHandler) \
    macro(PutByValWithFalseKeyTransitionNewlyAllocatingHandler, putByValWithFalseKeyTransitionNewlyAllocatingHandler) \
    macro(PutByValWithFalseKeyTransitionReallocatingHandler, putByValWithFalseKeyTransitionReallocatingHandler) \
    macro(PutByValWithFalseKeyTransitionReallocatingOutOfLineHandler, putByValWithFalseKeyTransitionReallocatingOutOfLineHandler) \
    macro(GetByValIndexedStringLoadHandler, getByValIndexedStringLoadHandler) \
    macro(GetByIdLoadMegamorphicHandler, getByIdLoadMegamorphicHandler) \
    macro(GetPrivateNameByIdLoadMegamorphicHandler, getPrivateNameByIdLoadMegamorphicHandler) \
    macro(PutByIdStoreMegamorphicHandler, putByIdStoreMegamorphicHandler) \
    macro(InByIdMegamorphicHandler, inByIdMegamorphicHandler) \
    macro(GetByValIndexedMegamorphicLoadHandler, getByValIndexedMegamorphicLoadHandler) \
    macro(GetPrivateNameIndexedMegamorphicLoadHandler, getPrivateNameIndexedMegamorphicLoadHandler) \
    macro(InByValIndexedMegamorphicInHandler, inByValIndexedMegamorphicInHandler) \
    macro(PutByValIndexedMegamorphicStoreHandler, putByValIndexedMegamorphicStoreHandler) \

#define JSC_FOR_EACH_VM_DEPENDENT_COMMON_THUNK(macro) \
    JSC_FOR_EACH_VM_DEPENDENT_EAGER_COMMON_THUNK(macro) \
    JSC_FOR_EACH_VM_DEPENDENT_LAZY_COMMON_THUNK(macro)

// List up super common stubs so that we initialize them eagerly.
#define JSC_FOR_EACH_COMMON_THUNK(macro) \
    JSC_FOR_EACH_VM_INDEPENDENT_COMMON_THUNK(macro) \
    JSC_FOR_EACH_VM_DEPENDENT_COMMON_THUNK(macro)

enum class CommonJITThunkID : uint16_t {
#define JSC_DEFINE_COMMON_JIT_THUNK_ID(name, func) name,
JSC_FOR_EACH_COMMON_THUNK(JSC_DEFINE_COMMON_JIT_THUNK_ID)
#undef JSC_DEFINE_COMMON_JIT_THUNK_ID
};

#define JSC_COUNT_COMMON_JIT_THUNK_ID(name, func) + 1
// The VM-independent thunks come first, so a CommonJITThunkID below this bound indexes a shared
// table and one at or above it indexes a VM's own table. Within each, the eager thunks come first,
// so an index below the eager count is already generated and one at or above it is generated on
// demand.
static constexpr unsigned numberOfVMIndependentEagerCommonThunkIDs = 0 JSC_FOR_EACH_VM_INDEPENDENT_EAGER_COMMON_THUNK(JSC_COUNT_COMMON_JIT_THUNK_ID);
static constexpr unsigned numberOfVMIndependentLazyCommonThunkIDs = 0 JSC_FOR_EACH_VM_INDEPENDENT_LAZY_COMMON_THUNK(JSC_COUNT_COMMON_JIT_THUNK_ID);
static constexpr unsigned numberOfVMIndependentCommonThunkIDs = 0 JSC_FOR_EACH_VM_INDEPENDENT_COMMON_THUNK(JSC_COUNT_COMMON_JIT_THUNK_ID);
static constexpr unsigned numberOfVMDependentEagerCommonThunkIDs = 0 JSC_FOR_EACH_VM_DEPENDENT_EAGER_COMMON_THUNK(JSC_COUNT_COMMON_JIT_THUNK_ID);
static constexpr unsigned numberOfVMDependentLazyCommonThunkIDs = 0 JSC_FOR_EACH_VM_DEPENDENT_LAZY_COMMON_THUNK(JSC_COUNT_COMMON_JIT_THUNK_ID);
static constexpr unsigned numberOfCommonThunkIDs = 0 JSC_FOR_EACH_COMMON_THUNK(JSC_COUNT_COMMON_JIT_THUNK_ID);
#undef JSC_COUNT_COMMON_JIT_THUNK_ID

class JITThunks final : private WeakHandleOwner {
    WTF_MAKE_TZONE_ALLOCATED(JITThunks);
public:
    JITThunks();
    ~JITThunks() final;

    CodePtr<JITThunkPtrTag> ctiNativeCall(VM&);
    CodePtr<JITThunkPtrTag> ctiNativeCallWithDebuggerHook(VM&);
    CodePtr<JITThunkPtrTag> ctiNativeConstruct(VM&);
    CodePtr<JITThunkPtrTag> ctiNativeConstructWithDebuggerHook(VM&);
    CodePtr<JITThunkPtrTag> ctiNativeTailCall(VM&);
    CodePtr<JITThunkPtrTag> ctiNativeTailCallWithoutSavedTags(VM&);
    CodePtr<JITThunkPtrTag> ctiInternalFunctionCall(VM&);
    CodePtr<JITThunkPtrTag> ctiInternalFunctionConstruct(VM&);

    MacroAssemblerCodeRef<JITThunkPtrTag> ctiStub(VM&, CommonJITThunkID);
    MacroAssemblerCodeRef<JITThunkPtrTag> ctiStub(VM&, ThunkGenerator);
    MacroAssemblerCodeRef<JITThunkPtrTag> ctiSlowPathFunctionStub(VM&, SlowPathFunction);

    NativeExecutable* hostFunctionStub(VM&, TaggedNativeFunction, TaggedNativeFunction constructor, ImplementationVisibility, unsigned length, const String& name);
    NativeExecutable* hostFunctionStub(VM&, TaggedNativeFunction, TaggedNativeFunction constructor, ThunkGenerator, ImplementationVisibility, Intrinsic, const DOMJIT::Signature*, unsigned length, const String& name);
    NativeExecutable* hostFunctionStub(VM&, TaggedNativeFunction, ThunkGenerator, ImplementationVisibility, Intrinsic, unsigned length, const String& name);

    void initialize(VM&);

private:
    template <typename GenerateThunk>
    MacroAssemblerCodeRef<JITThunkPtrTag> ctiStubImpl(ThunkGenerator key, GenerateThunk);

    MacroAssemblerCodeRef<JITThunkPtrTag> lazyCommonThunk(VM&, CommonJITThunkID);
    static MacroAssemblerCodeRef<JITThunkPtrTag> sharedLazyCommonThunk(CommonJITThunkID);

    FinalizeResult finalize(Handle<Unknown>, void* context) final;

    struct Entry {
        PackedRefPtr<ExecutableMemoryHandle> handle;
        bool needsCrossModifyingCodeFence;
    };
    using CTIStubMap = HashMap<ThunkGenerator, Entry>;

    using HostFunctionKey = std::tuple<TaggedNativeFunction, TaggedNativeFunction, ImplementationVisibility, unsigned, String>;

    struct WeakNativeExecutableHash {
        NODELETE static inline unsigned hash(const Weak<NativeExecutable>&);
        static inline unsigned hash(const NativeExecutable*);
        static unsigned hash(const HostFunctionKey& key)
        {
            return hash(std::get<0>(key), std::get<1>(key), std::get<2>(key), std::get<3>(key), std::get<4>(key));
        }

        NODELETE static inline bool equal(const Weak<NativeExecutable>&, const Weak<NativeExecutable>&);
        static inline bool equal(const Weak<NativeExecutable>&, const HostFunctionKey&);
        static inline bool equal(const Weak<NativeExecutable>&, const NativeExecutable*);
        static inline bool equal(const NativeExecutable&, const NativeExecutable&);
        static constexpr bool safeToCompareToEmptyOrDeleted = false;

    private:
        static unsigned hash(TaggedNativeFunction function, TaggedNativeFunction constructor, ImplementationVisibility implementationVisibility, unsigned length, const String& name)
        {
            Hasher hasher;
            WTF::add(hasher, function);
            WTF::add(hasher, constructor);
            WTF::add(hasher, implementationVisibility);
            WTF::add(hasher, length);
            if (!name.isNull())
                WTF::add(hasher, name);
            return hasher.hash();
        }
    };
    struct HostKeySearcher;
    struct NativeExecutableTranslator;

    using WeakNativeExecutableSet = HashSet<Weak<NativeExecutable>, WeakNativeExecutableHash>;

    // A lazy thunk is published with a release store to its state, so a request that finds it
    // generated reads its code with an acquire load and no lock, and each thunk's own lock keeps
    // generating one from blocking requests for the others. GeneratedOnCompilationThread records
    // that a thread about to run the code still owes it a crossModifyingCodeFence.
    enum class LazyThunkState : uint8_t { NotGenerated, GeneratedOnCompilationThread, Generated };

    struct LazyThunk {
        MacroAssemblerCodeRef<JITThunkPtrTag> codeRef;
        Atomic<LazyThunkState> state { LazyThunkState::NotGenerated };
        Lock lock;
    };

    // Filled by initialize() before any other thread can run, so reading it needs no lock.
    MacroAssemblerCodeRef<JITThunkPtrTag> m_eagerCommonThunks[numberOfVMDependentEagerCommonThunkIDs] { };
    LazyThunk m_lazyCommonThunks[numberOfVMDependentLazyCommonThunkIDs];
    CTIStubMap m_ctiStubMap;
    WeakNativeExecutableSet m_nativeExecutableSet;
    WTF::RecursiveLock m_lock;
};

} // namespace JSC

#endif // ENABLE(JIT)
