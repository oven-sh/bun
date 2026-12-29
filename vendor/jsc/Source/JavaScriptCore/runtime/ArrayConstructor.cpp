/*
 *  Copyright (C) 1999-2000 Harri Porten (porten@kde.org)
 *  Copyright (C) 2003-2022 Apple Inc. All rights reserved.
 *  Copyright (C) 2003 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2006 Alexey Proskuryakov (ap@nypop.com)
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Lesser General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Lesser General Public License for more details.
 *
 *  You should have received a copy of the GNU Lesser General Public
 *  License along with this library; if not, write to the Free Software
 *  Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301
 *  USA
 *
 */

#include "config.h"
#include "ArrayConstructor.h"

#include "AOTCompactTable.h"
#include "AOTRuntimeHooks.h"

#include "ArrayPrototype.h"
#include "ArrayPrototypeInlines.h"
#include "BuiltinNames.h"
#include "ClonedArguments.h"
#include "ExecutableBaseInlines.h"
#include "IndexingTypeInlines.h"
#include "JSCInlines.h"
#include "JSMapIterator.h"
#include "JSSet.h"
#include "JSSetInlines.h"
#include "JSSetIterator.h"
#include "MapIteratorPrototypeInlines.h"
#include "ProxyObject.h"
#include "SetIteratorPrototypeInlines.h"
#include <wtf/text/MakeString.h>

#include "VMInlines.h"

namespace JSC {

static JSC_DECLARE_HOST_FUNCTION(callArrayConstructor);
static JSC_DECLARE_HOST_FUNCTION(constructWithArrayConstructor);
static JSC_DECLARE_HOST_FUNCTION(arrayConstructorOf);

} // namespace JSC

#include "ArrayConstructor.lut.h"

namespace JSC {

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(ArrayConstructor);

const ClassInfo ArrayConstructor::s_info = { "Function"_s, &InternalFunction::s_info, &arrayConstructorTable, nullptr, CREATE_METHOD_TABLE(ArrayConstructor) };

/* Source for ArrayConstructor.lut.h
@begin arrayConstructorTable
  from      JSBuiltin                   DontEnum|Function 1
@end
*/

ArrayConstructor::ArrayConstructor(VM& vm, Structure* structure)
    : InternalFunction(vm, structure, callArrayConstructor, constructWithArrayConstructor)
{
}

void ArrayConstructor::finishCreation(VM& vm, JSGlobalObject* globalObject, ArrayPrototype* arrayPrototype)
{
    Base::finishCreation(vm, 1, Identifiers::ArrayAtom().string(), PropertyAdditionMode::WithoutStructureTransition);
    putDirectWithoutTransition(vm, Identifiers::prototypeAtom(), arrayPrototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    putDirectNonIndexAccessorWithoutTransition(vm, Identifiers::speciesSymbol(), globalObject->arraySpeciesGetterSetter(), PropertyAttribute::Accessor | PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum);

    // Bun: the members below are made with the object and are no rows of the table above, where upstream has them since
    // WebKit/WebKit@fe29e6680e. Why: JSTests/BUN-TEST-DIFFERENCES.md, section A17.
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::ofAtom(), arrayConstructorOf, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public, ArrayConstructorOfIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::isArrayAtom(), arrayConstructorIsArray, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, ArrayIsArrayIntrinsic);

    JSC_BUILTIN_FUNCTION_WITHOUT_TRANSITION(Identifiers::fromPrivateName(), arrayConstructorFromCodeGenerator, static_cast<unsigned>(PropertyAttribute::DontEnum));
    JSC_BUILTIN_FUNCTION_WITHOUT_TRANSITION(Identifiers::fromAsyncAtom(), arrayConstructorFromAsyncCodeGenerator, static_cast<unsigned>(PropertyAttribute::DontEnum));
}

// ------------------------------ Functions ---------------------------

JSArray* constructArrayWithSizeQuirk(JSGlobalObject* globalObject, ArrayAllocationProfile* profile, JSValue length, JSValue newTarget)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!length.isNumber())
        RELEASE_AND_RETURN(scope, constructArrayNegativeIndexed(globalObject, profile, &length, 1, newTarget));
    
    uint32_t n = length.toUInt32(globalObject);
    if (n != length.toNumber(globalObject)) {
        if (newTarget && newTarget != globalObject->arrayConstructor()) {
            JSObject* target = asObject(newTarget);
            JSValue prototype = target->get(globalObject, Identifiers::prototypeAtom());
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (!prototype.isObject()) {
                getFunctionRealm(globalObject, target);
                RETURN_IF_EXCEPTION(scope, nullptr);
            }
        }
        throwException(globalObject, scope, createRangeError(globalObject, ArrayInvalidLengthError));
        return nullptr;
    }
    RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, profile, n, newTarget));
}

static inline JSArray* constructArrayWithSizeQuirk(JSGlobalObject* globalObject, const ArgList& args, JSValue newTarget)
{
    // a single numeric argument denotes the array size (!)
    if (args.size() == 1)
        return constructArrayWithSizeQuirk(globalObject, nullptr, args.at(0), newTarget);

    // otherwise the array is constructed with the arguments in it
    return constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), args, newTarget);
}

JSC_DEFINE_HOST_FUNCTION(constructWithArrayConstructor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    ArgList args(callFrame);
    return JSValue::encode(constructArrayWithSizeQuirk(globalObject, args, callFrame->newTarget()));
}

JSC_DEFINE_HOST_FUNCTION(callArrayConstructor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    ArgList args(callFrame);
    return JSValue::encode(constructArrayWithSizeQuirk(globalObject, args, JSValue()));
}

JSC_DEFINE_HOST_FUNCTION(arrayConstructorIsArray, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool result = isArray(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsBoolean(result));
}

static ALWAYS_INLINE bool isArraySlowInline(JSGlobalObject* globalObject, ProxyObject* proxy)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    while (true) {
        if (proxy->isRevoked()) [[unlikely]] {
            auto* callFrame = vm.topJSCallFrame();
            auto* callee = callFrame && !callFrame->isNativeCalleeFrame() ? callFrame->jsCallee() : nullptr;
            ASCIILiteral calleeName = "Array.isArray"_s;
            auto* function = callee ? dynamicDowncast<JSFunction>(callee) : nullptr;
            // If this function is from a different globalObject than the one passed in above,
            // then this test will fail even if function is Object.prototype.toString. The only
            // way this test will be work everytime is if we check against the
            // Object.prototype.toString of the function's own globalObject.
            if (function && function == function->realm()->objectProtoToStringFunctionConcurrently())
                calleeName = "Object.prototype.toString"_s;
            throwTypeError(globalObject, scope, makeString(calleeName, " cannot be called on a Proxy that has been revoked"_s).impl());
            return false;
        }
        JSObject* argument = proxy->target();

        if (argument->type() == ArrayType ||  argument->type() == DerivedArrayType)
            return true;

        if (argument->type() != ProxyObjectType)
            return false;

        proxy = uncheckedDowncast<ProxyObject>(argument);
    }

    ASSERT_NOT_REACHED();
}

bool isArraySlow(JSGlobalObject* globalObject, ProxyObject* argument)
{
    return isArraySlowInline(globalObject, argument);
}

ALWAYS_INLINE JSArray* fastArrayOf(JSGlobalObject* globalObject, CallFrame* callFrame, size_t length)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!length)
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

    IndexingType indexingType = IsArray;
    for (unsigned i = 0; i < length; ++i)
        indexingType = leastUpperBoundOfIndexingTypeAndValue(indexingType, callFrame->uncheckedArgument(i));

    Structure* resultStructure = globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType);
    IndexingType resultIndexingType = resultStructure->indexingType();

    if (hasAnyArrayStorage(resultIndexingType)) [[unlikely]]
        return nullptr;

    ASSERT(!globalObject->isHavingABadTime());

    auto vectorLength = Butterfly::optimalContiguousVectorLength(resultStructure, length);
    void* memory = vm.auxiliarySpace().allocate(
        vm,
        Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)),
        nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    auto* resultButterfly = Butterfly::fromBase(memory, 0, 0);
    resultButterfly->setVectorLength(vectorLength);
    resultButterfly->setPublicLength(length);

    if (hasDouble(resultIndexingType)) {
        for (uint64_t i = 0; i < length; ++i) {
            JSValue value = callFrame->uncheckedArgument(i);
            ASSERT(value.isNumber());
            resultButterfly->contiguousDouble().atUnsafe(i) = value.asNumber();
        }
    } else if (hasInt32(resultIndexingType) || hasContiguous(resultIndexingType)) {
        for (size_t i = 0; i < length; ++i) {
            JSValue value = callFrame->uncheckedArgument(i);
            resultButterfly->contiguous().atUnsafe(i).setWithoutWriteBarrier(value);
        }
    } else
        RELEASE_ASSERT_NOT_REACHED();

    Butterfly::clearRange(resultIndexingType, resultButterfly, length, vectorLength);
    return JSArray::createWithButterfly(vm, nullptr, resultStructure, resultButterfly);
}
JSC_DEFINE_HOST_FUNCTION(arrayConstructorOf, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());
    size_t length = callFrame->argumentCount();
    if (thisValue == globalObject->arrayConstructor() || !thisValue.isConstructor()) [[likely]] {
        JSArray* result = fastArrayOf(globalObject, callFrame, length);
        RETURN_IF_EXCEPTION(scope, { });
        if (result) [[likely]]
            return JSValue::encode(result);
    }

    JSObject* result = nullptr;
    if (thisValue.isConstructor()) {
        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(jsNumber(length)),
        });
        result = construct(globalObject, thisValue, ArgList { args.data(), args.size() }, "Array.of did not get a valid constructor");
        RETURN_IF_EXCEPTION(scope, { });
    } else {
        result = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithUndecided), length);
        if (!result) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return { };
        }
    }

    for (unsigned i = 0; i < length; ++i) {
        JSValue value = callFrame->uncheckedArgument(i);
        result->putDirectIndex(globalObject, i, value, 0, PutDirectIndexShouldThrow);
        RETURN_IF_EXCEPTION(scope, { });
    }

    scope.release();
    setLength(globalObject, vm, result, length);
    return JSValue::encode(result);
}

NODELETE static ALWAYS_INLINE unsigned getArgumentsLength(ScopedArguments* arguments)
{
    return arguments->internalLength();
}

NODELETE static ALWAYS_INLINE unsigned getArgumentsLength(DirectArguments* arguments)
{
    return arguments->internalLength();
}

NODELETE static ALWAYS_INLINE unsigned getArgumentsLength(ClonedArguments* arguments)
{
    ASSERT(arguments->isIteratorProtocolFastAndNonObservable());
    JSValue lengthValue = arguments->getDirect(clonedArgumentsLengthPropertyOffset);
    ASSERT(lengthValue.isInt32() && lengthValue.asInt32() >= 0);
    return lengthValue.asInt32();
}

template<typename Arguments>
static ALWAYS_INLINE void forEachArgumentsElement(JSGlobalObject* globalObject, Arguments* arguments, unsigned length, NOESCAPE const Invocable<void(JSValue, unsigned)> auto& func)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    unsigned i;
    for (i = 0; i < length; ++i) {
        JSValue value = arguments->tryGetIndexQuickly(i);
        if (!value)
            break;
        func(value, i);
    }
    for (; i < length; ++i) {
        JSValue value = arguments->get(globalObject, i);
        RETURN_IF_EXCEPTION(scope, void());
        func(value, i);
    }
}

template<typename Arguments>
static ALWAYS_INLINE JSArray* tryCreateArrayFromArguments(JSGlobalObject* globalObject, Arguments* arguments)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    unsigned length = getArgumentsLength(arguments);

    if (!length)
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

    if (length > MAX_STORAGE_VECTOR_LENGTH) [[unlikely]]
        return nullptr;

    IndexingType indexingType = IsArray;
    forEachArgumentsElement(globalObject, arguments, length, [&](JSValue value, unsigned) {
        indexingType = leastUpperBoundOfIndexingTypeAndValue(indexingType, value);
    });
    RETURN_IF_EXCEPTION(scope, nullptr);

    Structure* resultStructure = globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType);
    IndexingType resultIndexingType = resultStructure->indexingType();

    if (hasAnyArrayStorage(resultIndexingType)) [[unlikely]]
        return nullptr;

    ASSERT(!globalObject->isHavingABadTime());

    auto vectorLength = Butterfly::optimalContiguousVectorLength(resultStructure, length);
    void* memory = vm.auxiliarySpace().allocate(
        vm,
        Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)),
        nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    auto* resultButterfly = Butterfly::fromBase(memory, 0, 0);
    resultButterfly->setVectorLength(vectorLength);
    resultButterfly->setPublicLength(length);

    if (hasDouble(resultIndexingType)) {
        forEachArgumentsElement(globalObject, arguments, length, [&](JSValue value, unsigned i) {
            ASSERT(value.isNumber());
            resultButterfly->contiguousDouble().atUnsafe(i) = value.asNumber();
        });
        RETURN_IF_EXCEPTION(scope, nullptr);
    } else if (hasInt32(resultIndexingType) || hasContiguous(resultIndexingType)) {
        forEachArgumentsElement(globalObject, arguments, length, [&](JSValue value, unsigned i) {
            resultButterfly->contiguous().atUnsafe(i).setWithoutWriteBarrier(value);
        });
        RETURN_IF_EXCEPTION(scope, nullptr);
    } else
        RELEASE_ASSERT_NOT_REACHED();

    Butterfly::clearRange(resultIndexingType, resultButterfly, length, vectorLength);
    return JSArray::createWithButterfly(vm, nullptr, resultStructure, resultButterfly);
}

static JSArray* tryCreateArrayFromScopedArguments(JSGlobalObject* globalObject, ScopedArguments* arguments)
{
    return tryCreateArrayFromArguments(globalObject, arguments);
}

static JSArray* tryCreateArrayFromDirectArguments(JSGlobalObject* globalObject, DirectArguments* arguments)
{
    return tryCreateArrayFromArguments(globalObject, arguments);
}

static JSArray* tryCreateArrayFromClonedArguments(JSGlobalObject* globalObject, ClonedArguments* arguments)
{
    return tryCreateArrayFromArguments(globalObject, arguments);
}

#if ENABLE(AOT)
template<typename Helper>
static NEVER_INLINE JSArray* tryCreateArrayFromCompactStorage(JSGlobalObject* globalObject, JSCell* storageCell, typename Helper::Entry startEntry, IterationKind kind)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto forEachElement = [&](const auto& functor) ALWAYS_INLINE_LAMBDA {
        AOT::CompactTable::forEachInColumn(vm, storageCell, startEntry, kind == IterationKind::Keys, functor);
    };

    IndexingType indexingType = IsArray;
    unsigned length = 0;
    forEachElement([&](JSValue element) {
        indexingType = leastUpperBoundOfIndexingTypeAndValue(indexingType, element);
        ++length;
    });

    if (!length)
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

    Structure* resultStructure = globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType);
    IndexingType resultIndexingType = resultStructure->indexingType();

    if (hasAnyArrayStorage(resultIndexingType)) [[unlikely]]
        return nullptr;

    ASSERT(!globalObject->isHavingABadTime());

    auto vectorLength = Butterfly::optimalContiguousVectorLength(resultStructure, length);
    void* memory = vm.auxiliarySpace().allocate(
        vm,
        Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)),
        nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    DeferGC deferGC(vm);
    auto* resultButterfly = Butterfly::fromBase(memory, 0, 0);
    resultButterfly->setVectorLength(vectorLength);
    resultButterfly->setPublicLength(length);

    size_t i = 0;
    if (hasDouble(resultIndexingType)) {
        forEachElement([&](JSValue element) {
            ASSERT(element.isNumber());
            resultButterfly->contiguousDouble().atUnsafe(i) = element.asNumber();
            ++i;
        });
    } else if (hasInt32(resultIndexingType) || hasContiguous(resultIndexingType)) {
        forEachElement([&](JSValue element) {
            resultButterfly->contiguous().atUnsafe(i).setWithoutWriteBarrier(element);
            ++i;
        });
    } else
        RELEASE_ASSERT_NOT_REACHED();

    Butterfly::clearRange(resultIndexingType, resultButterfly, length, vectorLength);
    return JSArray::createWithButterfly(vm, nullptr, resultStructure, resultButterfly);
}
#endif

static JSArray* tryCreateArrayFromSet(JSGlobalObject* globalObject, JSSet* set)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    unsigned length = set->size();

    if (!length)
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

    JSCell* storageCell = set->storageOrSentinel(vm);
    if (storageCell == vm.orderedHashTableSentinel())
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

#if ENABLE(AOT)
    if (JSSet::Helper::isCompact(*storageCell)) [[unlikely]]
        RELEASE_AND_RETURN(scope, tryCreateArrayFromCompactStorage<JSSet::Helper>(globalObject, storageCell, 0, IterationKind::Keys));
#endif

    auto* storage = uncheckedDowncast<JSSet::Storage>(storageCell);

    // First pass: determine indexing type
    IndexingType indexingType = IsArray;
    JSSet::Helper::Entry entry = 0;

    while (true) {
        storageCell = JSSet::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
        if (storageCell == vm.orderedHashTableSentinel())
            break;

        auto* currentStorage = uncheckedDowncast<JSSet::Storage>(storageCell);
        entry = JSSet::Helper::iterationEntry(*currentStorage) + 1;
        JSValue entryKey = JSSet::Helper::getIterationEntryKey(*currentStorage);

        indexingType = leastUpperBoundOfIndexingTypeAndValue(indexingType, entryKey);
        storage = currentStorage;
    }

    Structure* resultStructure = globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType);
    IndexingType resultIndexingType = resultStructure->indexingType();

    if (hasAnyArrayStorage(resultIndexingType)) [[unlikely]]
        return nullptr;

    ASSERT(!globalObject->isHavingABadTime());

    auto vectorLength = Butterfly::optimalContiguousVectorLength(resultStructure, length);
    void* memory = vm.auxiliarySpace().allocate(
        vm,
        Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)),
        nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    auto* resultButterfly = Butterfly::fromBase(memory, 0, 0);
    resultButterfly->setVectorLength(vectorLength);
    resultButterfly->setPublicLength(length);

    // Second pass: copy elements
    storageCell = set->storageOrSentinel(vm);
    if (storageCell == vm.orderedHashTableSentinel()) [[unlikely]]
        return nullptr;
    storage = uncheckedDowncast<JSSet::Storage>(storageCell);

    entry = 0;
    size_t i = 0;

    if (hasDouble(resultIndexingType)) {
        while (true) {
            storageCell = JSSet::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
            if (storageCell == vm.orderedHashTableSentinel())
                break;

            auto* currentStorage = uncheckedDowncast<JSSet::Storage>(storageCell);
            entry = JSSet::Helper::iterationEntry(*currentStorage) + 1;
            JSValue value = JSSet::Helper::getIterationEntryKey(*currentStorage);

            ASSERT(value.isNumber());
            resultButterfly->contiguousDouble().atUnsafe(i) = value.asNumber();
            ++i;
            storage = currentStorage;
        }
    } else if (hasInt32(resultIndexingType) || hasContiguous(resultIndexingType)) {
        while (true) {
            storageCell = JSSet::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
            if (storageCell == vm.orderedHashTableSentinel())
                break;

            auto* currentStorage = uncheckedDowncast<JSSet::Storage>(storageCell);
            entry = JSSet::Helper::iterationEntry(*currentStorage) + 1;
            JSValue value = JSSet::Helper::getIterationEntryKey(*currentStorage);

            resultButterfly->contiguous().atUnsafe(i).setWithoutWriteBarrier(value);
            ++i;
            storage = currentStorage;
        }
    } else
        RELEASE_ASSERT_NOT_REACHED();

    Butterfly::clearRange(resultIndexingType, resultButterfly, length, vectorLength);
    return JSArray::createWithButterfly(vm, nullptr, resultStructure, resultButterfly);
}

static JSArray* tryCreateArrayFromMapIterator(JSGlobalObject* globalObject, JSMapIterator* mapIterator)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSMap* map = mapIterator->iteratedObject();
    if (!map) [[unlikely]]
        return nullptr;

    IterationKind kind = mapIterator->kind();
    ASSERT(kind == IterationKind::Keys || kind == IterationKind::Values);

    JSCell* storageCell = mapIterator->tryGetStorage();
    if (storageCell == vm.orderedHashTableSentinel())
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));
    if (!storageCell) {
        storageCell = map->storageOrSentinel(vm);
        if (storageCell == vm.orderedHashTableSentinel())
            RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));
    }

    JSMap::Helper::Entry startEntry = mapIterator->entry();

#if ENABLE(AOT)
    if (JSMap::Helper::isCompact(*storageCell)) [[unlikely]] {
        JSArray* result = tryCreateArrayFromCompactStorage<JSMap::Helper>(globalObject, storageCell, startEntry, kind);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (result && result->length())
            mapIterator->close(vm);
        return result;
    }
#endif

    auto* storage = uncheckedDowncast<JSMap::Storage>(storageCell);

    IndexingType indexingType = IsArray;
    JSMap::Helper::Entry entry = startEntry;
    unsigned length = 0;

    while (true) {
        JSCell* nextCell = JSMap::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
        if (nextCell == vm.orderedHashTableSentinel())
            break;

        auto* currentStorage = uncheckedDowncast<JSMap::Storage>(nextCell);
        entry = JSMap::Helper::iterationEntry(*currentStorage) + 1;

        JSValue entryValue;
        if (kind == IterationKind::Keys)
            entryValue = JSMap::Helper::getIterationEntryKey(*currentStorage);
        else
            entryValue = JSMap::Helper::getIterationEntryValue(*currentStorage);

        indexingType = leastUpperBoundOfIndexingTypeAndValue(indexingType, entryValue);
        ++length;
        storage = currentStorage;
    }

    if (!length)
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

    Structure* resultStructure = globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType);
    IndexingType resultIndexingType = resultStructure->indexingType();

    if (hasAnyArrayStorage(resultIndexingType)) [[unlikely]]
        return nullptr;

    ASSERT(!globalObject->isHavingABadTime());

    auto vectorLength = Butterfly::optimalContiguousVectorLength(resultStructure, length);
    void* memory = vm.auxiliarySpace().allocate(
        vm,
        Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)),
        nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    auto* resultButterfly = Butterfly::fromBase(memory, 0, 0);
    resultButterfly->setVectorLength(vectorLength);
    resultButterfly->setPublicLength(length);

    storageCell = mapIterator->tryGetStorage();
    if (!storageCell)
        storageCell = map->storageOrSentinel(vm);
    storage = uncheckedDowncast<JSMap::Storage>(storageCell);
    entry = startEntry;
    size_t i = 0;

    if (hasDouble(resultIndexingType)) {
        while (true) {
            JSCell* nextCell = JSMap::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
            if (nextCell == vm.orderedHashTableSentinel())
                break;

            auto* currentStorage = uncheckedDowncast<JSMap::Storage>(nextCell);
            entry = JSMap::Helper::iterationEntry(*currentStorage) + 1;

            JSValue value;
            if (kind == IterationKind::Keys)
                value = JSMap::Helper::getIterationEntryKey(*currentStorage);
            else
                value = JSMap::Helper::getIterationEntryValue(*currentStorage);

            ASSERT(value.isNumber());
            resultButterfly->contiguousDouble().atUnsafe(i) = value.asNumber();
            ++i;
            storage = currentStorage;
        }
    } else if (hasInt32(resultIndexingType) || hasContiguous(resultIndexingType)) {
        while (true) {
            JSCell* nextCell = JSMap::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
            if (nextCell == vm.orderedHashTableSentinel())
                break;

            auto* currentStorage = uncheckedDowncast<JSMap::Storage>(nextCell);
            entry = JSMap::Helper::iterationEntry(*currentStorage) + 1;

            JSValue value;
            if (kind == IterationKind::Keys)
                value = JSMap::Helper::getIterationEntryKey(*currentStorage);
            else
                value = JSMap::Helper::getIterationEntryValue(*currentStorage);

            resultButterfly->contiguous().atUnsafe(i).setWithoutWriteBarrier(value);
            ++i;
            storage = currentStorage;
        }
    } else
        RELEASE_ASSERT_NOT_REACHED();

    Butterfly::clearRange(resultIndexingType, resultButterfly, length, vectorLength);

    mapIterator->close(vm);

    return JSArray::createWithButterfly(vm, nullptr, resultStructure, resultButterfly);
}

static JSArray* tryCreateArrayFromSetIterator(JSGlobalObject* globalObject, JSSetIterator* setIterator)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSSet* set = setIterator->iteratedObject();
    if (!set) [[unlikely]]
        return nullptr;

    ASSERT(setIterator->kind() == IterationKind::Keys || setIterator->kind() == IterationKind::Values);

    JSCell* storageCell = setIterator->tryGetStorage();
    if (storageCell == vm.orderedHashTableSentinel())
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));
    if (!storageCell) {
        storageCell = set->storageOrSentinel(vm);
        if (storageCell == vm.orderedHashTableSentinel())
            RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));
    }

    JSSet::Helper::Entry startEntry = setIterator->entry();

#if ENABLE(AOT)
    if (JSSet::Helper::isCompact(*storageCell)) [[unlikely]] {
        JSArray* result = tryCreateArrayFromCompactStorage<JSSet::Helper>(globalObject, storageCell, startEntry, IterationKind::Keys);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (result && result->length())
            setIterator->close(vm);
        return result;
    }
#endif

    auto* storage = uncheckedDowncast<JSSet::Storage>(storageCell);

    IndexingType indexingType = IsArray;
    JSSet::Helper::Entry entry = startEntry;
    unsigned length = 0;

    while (true) {
        JSCell* nextCell = JSSet::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
        if (nextCell == vm.orderedHashTableSentinel())
            break;

        auto* currentStorage = uncheckedDowncast<JSSet::Storage>(nextCell);
        entry = JSSet::Helper::iterationEntry(*currentStorage) + 1;
        JSValue entryValue = JSSet::Helper::getIterationEntryKey(*currentStorage);

        indexingType = leastUpperBoundOfIndexingTypeAndValue(indexingType, entryValue);
        ++length;
        storage = currentStorage;
    }

    if (!length)
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

    Structure* resultStructure = globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType);
    IndexingType resultIndexingType = resultStructure->indexingType();

    if (hasAnyArrayStorage(resultIndexingType)) [[unlikely]]
        return nullptr;

    ASSERT(!globalObject->isHavingABadTime());

    auto vectorLength = Butterfly::optimalContiguousVectorLength(resultStructure, length);
    void* memory = vm.auxiliarySpace().allocate(
        vm,
        Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)),
        nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    auto* resultButterfly = Butterfly::fromBase(memory, 0, 0);
    resultButterfly->setVectorLength(vectorLength);
    resultButterfly->setPublicLength(length);

    storageCell = setIterator->tryGetStorage();
    if (!storageCell)
        storageCell = set->storageOrSentinel(vm);
    storage = uncheckedDowncast<JSSet::Storage>(storageCell);
    entry = startEntry;
    size_t i = 0;

    if (hasDouble(resultIndexingType)) {
        while (true) {
            JSCell* nextCell = JSSet::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
            if (nextCell == vm.orderedHashTableSentinel())
                break;

            auto* currentStorage = uncheckedDowncast<JSSet::Storage>(nextCell);
            entry = JSSet::Helper::iterationEntry(*currentStorage) + 1;
            JSValue value = JSSet::Helper::getIterationEntryKey(*currentStorage);

            ASSERT(value.isNumber());
            resultButterfly->contiguousDouble().atUnsafe(i) = value.asNumber();
            ++i;
            storage = currentStorage;
        }
    } else if (hasInt32(resultIndexingType) || hasContiguous(resultIndexingType)) {
        while (true) {
            JSCell* nextCell = JSSet::Helper::nextAndUpdateIterationEntry(vm, *storage, entry);
            if (nextCell == vm.orderedHashTableSentinel())
                break;

            auto* currentStorage = uncheckedDowncast<JSSet::Storage>(nextCell);
            entry = JSSet::Helper::iterationEntry(*currentStorage) + 1;
            JSValue value = JSSet::Helper::getIterationEntryKey(*currentStorage);

            resultButterfly->contiguous().atUnsafe(i).setWithoutWriteBarrier(value);
            ++i;
            storage = currentStorage;
        }
    } else
        RELEASE_ASSERT_NOT_REACHED();

    Butterfly::clearRange(resultIndexingType, resultButterfly, length, vectorLength);

    setIterator->close(vm);

    return JSArray::createWithButterfly(vm, nullptr, resultStructure, resultButterfly);
}

static ALWAYS_INLINE JSArray* tryCreateArrayFromIterableFastInline(JSGlobalObject*, JSValue items);

JSC_DEFINE_HOST_FUNCTION(arrayConstructorPrivateFromFastWithoutMapFn, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    ASSERT(callFrame->argumentCount() == 2);

    JSValue constructor = callFrame->uncheckedArgument(0);
    if (constructor != globalObject->arrayConstructor() && constructor.isObject()) [[unlikely]]
        return JSValue::encode(jsUndefined());

    JSArray* result = tryCreateArrayFromIterableFastInline(globalObject, callFrame->uncheckedArgument(1));
    if (result)
        RELEASE_AND_RETURN(scope, JSValue::encode(result));
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsUndefined());
}

JSArray* tryCreateArrayFromIterableFast(JSGlobalObject* globalObject, JSValue items)
{
    return tryCreateArrayFromIterableFastInline(globalObject, items);
}

static ALWAYS_INLINE JSArray* tryCreateArrayFromIterableFastInline(JSGlobalObject* globalObject, JSValue items)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSArray* result = nullptr;
    if (isJSArray(items)) [[likely]] {
        // For `Array.from(array)`
        result = tryCloneArrayFromFast<ArrayFillMode::Undefined>(globalObject, items);
        RETURN_IF_EXCEPTION(scope, { });
    } else if (items && items.isCell() && TypeInfo::isArgumentsType(items.asCell()->type())) {
        // For `Array.from(arguments)`
        switch (items.asCell()->type()) {
        case DirectArgumentsType: {
            auto* arguments = uncheckedDowncast<DirectArguments>(items.asCell());
            if (arguments->isIteratorProtocolFastAndNonObservable()) [[likely]] {
                result = tryCreateArrayFromDirectArguments(globalObject, arguments);
                RETURN_IF_EXCEPTION(scope, { });
            }
            break;
        }
        case ScopedArgumentsType: {
            auto* arguments = uncheckedDowncast<ScopedArguments>(items.asCell());
            if (arguments->isIteratorProtocolFastAndNonObservable()) [[likely]] {
                result = tryCreateArrayFromScopedArguments(globalObject, arguments);
                RETURN_IF_EXCEPTION(scope, { });
            }
            break;
        }
        case ClonedArgumentsType: {
            auto* arguments = uncheckedDowncast<ClonedArguments>(items.asCell());
            if (arguments->isIteratorProtocolFastAndNonObservable()) [[likely]] {
                result = tryCreateArrayFromClonedArguments(globalObject, arguments);
                RETURN_IF_EXCEPTION(scope, { });
            }
            break;
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
    } else if (items && items.isCell() && items.asCell()->type() == JSSetType) {
        // For `Array.from(set)`
        auto* set = uncheckedDowncast<JSSet>(items.asCell());
        if (set->isIteratorProtocolFastAndNonObservable()) [[likely]] {
            result = tryCreateArrayFromSet(globalObject, set);
            RETURN_IF_EXCEPTION(scope, { });
        }
    } else if (items && items.isCell() && items.asCell()->type() == JSMapIteratorType) {
        // For `Array.from(map.keys())`, `Array.from(map.values())`
        auto* mapIterator = uncheckedDowncast<JSMapIterator>(items.asCell());
        if (mapIterator->kind() != IterationKind::Entries && mapIteratorProtocolIsFastAndNonObservable(vm, mapIterator)) [[likely]] {
            result = tryCreateArrayFromMapIterator(globalObject, mapIterator);
            RETURN_IF_EXCEPTION(scope, { });
        }
    } else if (items && items.isCell() && items.asCell()->type() == JSSetIteratorType) {
        // For `Array.from(set.keys())`, `Array.from(set.values())`
        auto* setIterator = uncheckedDowncast<JSSetIterator>(items.asCell());
        if (setIterator->kind() != IterationKind::Entries && setIteratorProtocolIsFastAndNonObservable(vm, setIterator)) [[likely]] {
            result = tryCreateArrayFromSetIterator(globalObject, setIterator);
            RETURN_IF_EXCEPTION(scope, { });
        }
    }
#if ENABLE(AOT)
    // For `Array.from(map)`, `Array.from(map.entries())`
    if (!result && vm.hasCompiledCode() && items && items.isCell())
        result = AOT::RuntimeHooks::tryCreateArrayOfPairs(globalObject, items.asCell());
#endif
    return result;
}

} // namespace JSC
