/*
 * Copyright (C) 2013-2023 Apple Inc. All rights reserved.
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
#include "JSInjectedScriptHost.h"

#include "AOTCompiledCallee.h"
#include "ArrayPrototype.h"
#include "ArrayStorage.h"
#include "BuiltinNames.h"
#include "Completion.h"
#include "DateInstance.h"
#include "DeferGCInlines.h"
#include "DirectArguments.h"
#include "EnumerationMode.h"
#include "FunctionPrototype.h"
#include "HeapAnalyzer.h"
#include "HeapIterationScope.h"
#include "HeapProfiler.h"
#include "InjectedScriptHost.h"
#include "IterationKind.h"
#include "IteratorOperations.h"
#include "JSArray.h"
#include "JSArrayIterator.h"
#include "JSBoundFunction.h"
#include "JSCInlines.h"
#include "JSCellButterfly.h"
#include "JSFinalizationRegistry.h"
#include "JSInjectedScriptHostPrototype.h"
#include "JSLexicalEnvironment.h"
#include "JSMap.h"
#include "JSMapIterator.h"
#include "JSPromise.h"
#include "JSPromisePrototype.h"
#include "JSScope.h"
#include "JSSet.h"
#include "JSSetIterator.h"
#include "JSStringIterator.h"
#include "JSTypedArrays.h"
#include "JSWeakMap.h"
#include "JSWeakObjectRef.h"
#include "JSWeakSet.h"
#include "MarkedSpaceInlines.h"
#include "ObjectConstructor.h"
#include "PreventCollectionScope.h"
#include "PropertyNameArray.h"
#include "ProxyObject.h"
#include "RegExpObject.h"
#include "ScopedArguments.h"
#include "SourceCode.h"
#include "SparseArrayValueMap.h"
#include "StructureCreateInlines.h"
#include "SymbolTable.h"
#include <algorithm>
#include <array>
#include <iterator>
#include <optional>
#include <wtf/Function.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/Lock.h>
#include <wtf/MathExtras.h>
#include <wtf/PrintStream.h>
#include <wtf/Scope.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/text/MakeString.h>

namespace Inspector {

using namespace JSC;

const ClassInfo JSInjectedScriptHost::s_info = { "InjectedScriptHost"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSInjectedScriptHost) };

JSInjectedScriptHost::JSInjectedScriptHost(VM& vm, Structure* structure, Ref<InjectedScriptHost>&& impl)
    : Base(vm, structure)
    , m_wrapped(WTF::move(impl))
{
}

JSObject* JSInjectedScriptHost::createPrototype(VM& vm, JSGlobalObject* globalObject)
{
    return JSInjectedScriptHostPrototype::create(vm, globalObject, JSInjectedScriptHostPrototype::createStructure(vm, globalObject, globalObject->objectPrototype()));
}

void JSInjectedScriptHost::destroy(JSC::JSCell* cell)
{
    JSInjectedScriptHost* thisObject = static_cast<JSInjectedScriptHost*>(cell);
    thisObject->JSInjectedScriptHost::~JSInjectedScriptHost();
}

JSValue JSInjectedScriptHost::evaluate(JSGlobalObject* globalObject) const
{
    return globalObject->evalFunction();
}

JSValue JSInjectedScriptHost::savedResultAlias(JSGlobalObject* globalObject) const
{
    auto savedResultAlias = impl().savedResultAlias();
    if (!savedResultAlias)
        return jsUndefined();
    return jsString(globalObject->vm(), savedResultAlias.value().impl());
}

JSValue JSInjectedScriptHost::evaluateWithScopeExtension(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue scriptValue = callFrame->argument(0);
    if (!scriptValue.isString())
        return throwTypeError(globalObject, scope, "InjectedScriptHost.evaluateWithScopeExtension first argument must be a string."_s);

    auto program = asString(scriptValue)->value(globalObject);
    RETURN_IF_EXCEPTION(scope, JSValue());

    NakedPtr<Exception> exception;
    JSObject* scopeExtension = callFrame->argument(1).getObject();

    bool didAllowRedeclaringSymbols = vm.allowRedeclaringSymbols();
    vm.setAllowRedeclaringSymbols(true);
    auto resetAllowRedeclaringSymbols = makeScopeExit([&] {
        vm.setAllowRedeclaringSymbols(didAllowRedeclaringSymbols);
    });

    JSValue result = JSC::evaluateWithScopeExtension(globalObject, makeSource(program->get(), callFrame->callerSourceOrigin(vm), SourceTaintedOrigin::Untainted), scopeExtension, exception);

    if (exception)
        throwException(globalObject, scope, exception);

    RELEASE_AND_RETURN(scope, result);
}

JSValue JSInjectedScriptHost::internalConstructorName(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    JSObject* object = uncheckedDowncast<JSObject>(callFrame->uncheckedArgument(0).toThis(globalObject, ECMAMode::sloppy()));
    return jsString(vm, JSObject::calculatedClassName(object));
}

JSValue JSInjectedScriptHost::isHTMLAllCollection(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    JSValue value = callFrame->uncheckedArgument(0);
    return jsBoolean(impl().isHTMLAllCollection(vm, value));
}

JSValue JSInjectedScriptHost::isNativeFunction(CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsBoolean(false);

    JSValue value = callFrame->uncheckedArgument(0);

    // Embedder callbacks, such as the getters of JSExport properties, are internal functions.
    if (value.inherits<InternalFunction>())
        return jsBoolean(true);

#if ENABLE(AOT)
    // A compiled function is the program's own code unless it belongs to the built-in module. This has to come
    // before the tests below: a full closure is a host function, and a slim closure is not a JSFunction.
    if (value.isCell() && AOT::CompiledCallee::isCompiledCallee(value.asCell()))
        return jsBoolean(AOT::belongsToBuiltinModule(value.asCell()));
#endif

    // A bound function is a host function, but it calls the function it is bound to.
    auto* function = dynamicDowncast<JSFunction>(value);
#if USE(BUN_JSC_ADDITIONS)
    // A builtin whose source has a URL is a function of one of Bun's JavaScript modules. Such a getter may have
    // side effects, so a preview must not call it: of the builtins, only the private ones are native.
    if (function && function->isBuiltinFunction() && !function->jsExecutable()->isPrivateBuiltinFunction())
        return jsBoolean(false);
#endif
    return jsBoolean(function && (function->isNonBoundHostFunction() || function->isBuiltinFunction()));
}

JSValue JSInjectedScriptHost::isPromiseRejectedWithNativeGetterTypeError(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* promise = dynamicDowncast<JSPromise>(callFrame->argument(0));
    if (!promise)
        return throwTypeError(globalObject, scope, "InjectedScriptHost.isPromiseRejectedWithNativeGetterTypeError first argument must be a Promise."_s);

    bool result = false;
    if (auto* errorInstance = dynamicDowncast<ErrorInstance>(promise->result()))
        result = errorInstance->isNativeGetterTypeError();
    return jsBoolean(result);
}

JSValue JSInjectedScriptHost::subtype(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    JSValue value = callFrame->uncheckedArgument(0);
    if (value.isString())
        return vm.smallStrings.stringString();
    if (value.isBoolean())
        return vm.smallStrings.booleanString();
    if (value.isNumber())
        return vm.smallStrings.numberString();
    if (value.isSymbol())
        return vm.smallStrings.symbolString();

    if (auto* object = dynamicDowncast<JSObject>(value)) {
        if (object->isErrorInstance())
            return jsNontrivialString(vm, "error"_s);

        // Consider class constructor functions class objects.
        JSFunction* function = dynamicDowncast<JSFunction>(value);
        if (function && function->isClassConstructorFunction())
            return jsNontrivialString(vm, "class"_s);

        if (object->inherits<JSArray>())
            return jsNontrivialString(vm, "array"_s);
        if (object->inherits<DirectArguments>() || object->inherits<ScopedArguments>())
            return jsNontrivialString(vm, "array"_s);

        if (object->inherits<DateInstance>())
            return jsNontrivialString(vm, "date"_s);
        if (object->inherits<RegExpObject>())
            return jsNontrivialString(vm, "regexp"_s);
        if (object->inherits<ProxyObject>())
            return jsNontrivialString(vm, "proxy"_s);
        if (object->inherits<JSWeakObjectRef>())
            return jsNontrivialString(vm, "weakref"_s);

        if (object->inherits<JSMap>())
            return jsNontrivialString(vm, "map"_s);
        if (object->inherits<JSSet>())
            return jsNontrivialString(vm, "set"_s);
        if (object->inherits<JSWeakMap>())
            return jsNontrivialString(vm, "weakmap"_s);
        if (object->inherits<JSWeakSet>())
            return jsNontrivialString(vm, "weakset"_s);

        if (object->inherits<JSStringIterator>())
            return jsNontrivialString(vm, "iterator"_s);

        if (object->inherits<JSArrayIterator>()
            || object->inherits<JSMapIterator>()
            || object->inherits<JSSetIterator>())
            return jsNontrivialString(vm, "iterator"_s);

        if (object->inherits<JSInt8Array>()
            || object->inherits<JSInt16Array>()
            || object->inherits<JSInt32Array>()
            || object->inherits<JSUint8Array>()
            || object->inherits<JSUint8ClampedArray>()
            || object->inherits<JSUint16Array>()
            || object->inherits<JSUint32Array>()
            || object->inherits<JSFloat16Array>()
            || object->inherits<JSFloat32Array>()
            || object->inherits<JSFloat64Array>()
            || object->inherits<JSBigInt64Array>()
            || object->inherits<JSBigUint64Array>())
            return jsNontrivialString(vm, "array"_s);
    }

    return impl().subtype(globalObject, value);
}

JSValue JSInjectedScriptHost::functionDetails(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    JSValue value = callFrame->uncheckedArgument(0);
    auto* function = dynamicDowncast<JSFunction>(value);
    if (!function)
        return jsUndefined();

    // FIXME: <https://webkit.org/b/87192> Web Inspector: Expose function scope / closure data

    auto* targetFunction = function;
    while (auto* boundFunction = dynamicDowncast<JSBoundFunction>(targetFunction)) {
        auto* nextTargetFunction = dynamicDowncast<JSFunction>(boundFunction->targetFunction());
        if (!nextTargetFunction) [[unlikely]]
            break;
        targetFunction = nextTargetFunction;
    }

    const SourceCode* sourceCode = targetFunction->sourceCode();
    if (!sourceCode)
        return jsUndefined();

    // In the inspector protocol all positions are 0-based while in SourceCode they are 1-based
    int lineNumber = sourceCode->firstLine().oneBasedInt();
    if (lineNumber)
        lineNumber -= 1;
    int columnNumber = sourceCode->startColumn().oneBasedInt();
    if (columnNumber)
        columnNumber -= 1;

    String scriptID = String::number(sourceCode->provider()->asID());
    JSObject* location = constructEmptyObject(globalObject);
    location->putDirect(vm, Identifiers::scriptIdAtom(), jsString(vm, scriptID.releaseImpl()));
    location->putDirect(vm, Identifiers::lineNumberAtom(), jsNumber(lineNumber));
    location->putDirect(vm, Identifiers::columnNumberAtom(), jsNumber(columnNumber));

    JSObject* result = constructEmptyObject(globalObject);
    result->putDirect(vm, Identifiers::locationAtom(), location);

    String name = function->name(vm);
    if (!name.isEmpty())
        result->putDirect(vm, Identifiers::nameAtom(), jsString(vm, name.releaseImpl()));

    String displayName = function->displayName(vm);
    if (!displayName.isEmpty())
        result->putDirect(vm, Identifiers::displayNameAtom(), jsString(vm, displayName.releaseImpl()));

    return result;
}

static JSObject* constructInternalProperty(JSGlobalObject* globalObject, const String& name, JSValue value)
{
    VM& vm = globalObject->vm();
    JSObject* result = constructEmptyObject(globalObject);
    result->putDirect(vm, Identifiers::nameAtom(), jsString(vm, name.impl()));
    result->putDirect(vm, Identifiers::valueAtom(), value);
    return result;
}

static bool collectSmallestSparseIndexes(const SparseArrayValueMap& map, uint32_t minIndex, uint64_t limit, Vector<uint32_t>& result)
{
    ASSERT(limit);
    result.reserveInitialCapacity(static_cast<size_t>(std::min<uint64_t>(limit, map.size())));

    if (limit >= map.size()) {
        for (const auto& entry : map) {
            uint32_t index = entry.index();
            if (index >= minIndex)
                result.append(index);
        }
        return false;
    }

    size_t heapLimit = static_cast<size_t>(limit);
    bool isHeap = false;
    for (const auto& entry : map) {
        uint32_t index = entry.index();
        if (index < minIndex)
            continue;
        if (result.size() < heapLimit) {
            result.append(index);
            if (result.size() == heapLimit) {
                std::ranges::make_heap(result);
                isHeap = true;
            }
        } else if (index < result.first()) {
            std::ranges::pop_heap(result);
            result.last() = index;
            std::ranges::push_heap(result);
        }
    }
    return isHeap;
}

static std::optional<uint32_t> findSparseIndexAtRank(const SparseArrayValueMap& map, uint32_t startIndex, uint64_t targetRank, uint64_t& countIfInsufficient)
{
    uint32_t prefix = 0;
    uint32_t prefixMask = 0;

    for (unsigned shift = 24; ; shift -= 8) {
        std::array<uint32_t, 256> counts { };
        uint64_t totalInPrefix = 0;
        for (const auto& entry : map) {
            uint32_t index = entry.index();
            if (index < startIndex || (index & prefixMask) != prefix)
                continue;
            ++counts[(index >> shift) & 0xff];
            ++totalInPrefix;
        }

        if (totalInPrefix <= targetRank) {
            ASSERT(!prefixMask);
            countIfInsufficient = totalInPrefix;
            return std::nullopt;
        }

        for (unsigned bucket = 0; bucket < counts.size(); ++bucket) {
            if (targetRank < counts[bucket]) {
                prefix |= bucket << shift;
                prefixMask |= 0xffu << shift;
                break;
            }
            targetRank -= counts[bucket];
        }

        if (!shift)
            return prefix;
    }
}

static void collectSparseIndexes(const SparseArrayValueMap& map, uint32_t startIndex, uint64_t skipCount, uint64_t maxCount, uint64_t& skipped, Vector<uint32_t>& indexes)
{
    uint64_t remainingSkip = skipCount - skipped;
    uint64_t remainingCount = maxCount - indexes.size();
    if (!remainingCount) {
        for (const auto& entry : map) {
            if (entry.index() < startIndex)
                continue;
            if (++skipped == skipCount)
                break;
        }
        return;
    }

    if (map.isEmpty())
        return;

    uint32_t minIndex = startIndex;
    constexpr uint64_t maxInlineSkip = 4096;
    if (remainingSkip > std::max(remainingCount, maxInlineSkip)) {
        uint64_t countIfInsufficient = 0;
        auto rankIndex = findSparseIndexAtRank(map, startIndex, remainingSkip, countIfInsufficient);
        if (!rankIndex) {
            skipped += countIfInsufficient;
            return;
        }
        skipped = skipCount;
        remainingSkip = 0;
        minIndex = *rankIndex;
    }

    uint64_t heapLimit = remainingSkip + remainingCount;
    Vector<uint32_t> sparseIndexes;
    bool isHeap = collectSmallestSparseIndexes(map, minIndex, heapLimit, sparseIndexes);

    if (sparseIndexes.size() <= remainingSkip) {
        skipped += sparseIndexes.size();
        return;
    }

    skipped += remainingSkip;
    if (!remainingSkip) {
        if (isHeap)
            std::ranges::sort_heap(sparseIndexes);
        else
            std::ranges::sort(sparseIndexes);
        if (indexes.isEmpty())
            indexes = WTF::move(sparseIndexes);
        else
            indexes.append(sparseIndexes.span());
        return;
    }

    size_t skipOffset = static_cast<size_t>(remainingSkip);
    auto span = sparseIndexes.mutableSpan();
    std::ranges::nth_element(span, std::next(span.begin(), static_cast<ptrdiff_t>(skipOffset)));
    auto slice = span.subspan(skipOffset);
    std::ranges::sort(slice);
    indexes.append(slice);
}

JSValue JSInjectedScriptHost::arrayIndexes(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 4) [[unlikely]]
        return jsNull();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSArray* array = dynamicDowncast<JSArray>(callFrame->uncheckedArgument(0));
    if (!array)
        return jsNull();

    uint32_t startIndex = static_cast<uint32_t>(std::min<double>(std::max(0.0, callFrame->uncheckedArgument(1).toNumber(globalObject)), std::numeric_limits<uint32_t>::max()));
    RETURN_IF_EXCEPTION(scope, { });
    uint64_t skipCount = std::min<double>(std::max(0.0, callFrame->uncheckedArgument(2).toNumber(globalObject)), std::numeric_limits<uint32_t>::max());
    RETURN_IF_EXCEPTION(scope, { });
    uint64_t maxCount = std::min<double>(std::max(0.0, callFrame->uncheckedArgument(3).toNumber(globalObject)), std::numeric_limits<uint32_t>::max());
    RETURN_IF_EXCEPTION(scope, { });

    uint64_t skipped = 0;
    Vector<uint32_t> indexes;
    auto appendAscending = [&](uint32_t index) -> bool {
        if (skipped < skipCount) {
            ++skipped;
            return skipped < skipCount || maxCount > 0;
        }
        if (!maxCount)
            return false;
        indexes.append(index);
        return indexes.size() < maxCount;
    };

    switch (array->indexingType()) {
    case ALL_BLANK_INDEXING_TYPES:
    case ALL_UNDECIDED_INDEXING_TYPES:
        break;

    case ALL_INT32_INDEXING_TYPES:
    case ALL_CONTIGUOUS_INDEXING_TYPES: {
        if (!skipCount && !maxCount)
            break;
        Butterfly* butterfly = array->butterfly();
        uint64_t usedLength = butterfly->publicLength();
        for (uint64_t i = startIndex; i < usedLength; ++i) {
            if (!butterfly->contiguous().at(array, i))
                continue;
            if (!appendAscending(static_cast<uint32_t>(i)))
                break;
        }
        break;
    }

    case ALL_DOUBLE_INDEXING_TYPES: {
        if (!skipCount && !maxCount)
            break;
        Butterfly* butterfly = array->butterfly();
        uint64_t usedLength = butterfly->publicLength();
        for (uint64_t i = startIndex; i < usedLength; ++i) {
            double value = butterfly->contiguousDouble().at(array, i);
            if (value != value)
                continue;
            if (!appendAscending(static_cast<uint32_t>(i)))
                break;
        }
        break;
    }

    case ALL_ARRAY_STORAGE_INDEXING_TYPES: {
        if (!skipCount && !maxCount)
            break;
        ArrayStorage* storage = array->butterfly()->arrayStorage();
        uint64_t usedVectorLength = std::min(storage->length(), storage->vectorLength());
        WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
        for (uint64_t i = startIndex; i < usedVectorLength; ++i) {
            if (!storage->m_vector[i])
                continue;
            if (!appendAscending(static_cast<uint32_t>(i)))
                break;
        }
        WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
        if (SparseArrayValueMap* map = storage->m_sparseMap.get()) {
            if (skipped < skipCount || indexes.size() < maxCount)
                collectSparseIndexes(*map, startIndex, skipCount, maxCount, skipped, indexes);
        }
        break;
    }

    default:
        return jsNull();
    }

    JSArray* presentIndexes = constructEmptyArray(globalObject, nullptr, static_cast<unsigned>(indexes.size()));
    RETURN_IF_EXCEPTION(scope, { });
    for (size_t i = 0; i < indexes.size(); ++i) {
        presentIndexes->putDirectIndex(globalObject, static_cast<unsigned>(i), jsNumber(indexes[i]));
        RETURN_IF_EXCEPTION(scope, { });
    }

    JSArray* result = constructEmptyArray(globalObject, nullptr, 2);
    RETURN_IF_EXCEPTION(scope, { });
    result->putDirectIndex(globalObject, 0, jsNumber(skipped));
    RETURN_IF_EXCEPTION(scope, { });
    result->putDirectIndex(globalObject, 1, presentIndexes);
    RETURN_IF_EXCEPTION(scope, { });
    return result;
}

JSValue JSInjectedScriptHost::getOwnPrivatePropertySymbols(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1) [[unlikely]]
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = callFrame->uncheckedArgument(0);

    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, JSValue());

    JSObject* object = dynamicDowncast<JSObject>(value);
    if (!object || object->structure()->isCompiledStructure()) [[unlikely]]
        return result;

    unsigned index = 0;
    PropertyNameArrayBuilder propertyNames(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Include);
    JSObject::getOwnPropertyNames(object, globalObject, propertyNames, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, { });
    for (const auto& propertyName : propertyNames) {
        if (!propertyName.isPrivateName())
            continue;

        // Authored private properties are indistinguishable from internal private properties except for their use of the `#` prefix.
        if (!propertyName.string().startsWith('#'))
            continue;

        result->putDirectIndex(globalObject, index++, Symbol::create(vm, *static_cast<SymbolImpl*>(propertyName.impl())));
        RETURN_IF_EXCEPTION(scope, { });
    }

    return result;
}

JSValue JSInjectedScriptHost::getOwnPrivatePropertyMethods(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1) [[unlikely]]
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = callFrame->uncheckedArgument(0);

    // Static private methods/accessors are not accessible through the prototype chain, so only
    // surface them when the class constructor or its `prototype` is the object being inspected.
    bool isDirectlyInspectingObject = callFrame->argument(1).toBoolean(globalObject);

    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, JSValue());

    JSObject* object = dynamicDowncast<JSObject>(value);
    if (!object) [[unlikely]]
        return result;

    Identifier nameIdentifier = Identifiers::nameAtom();
    Identifier valueIdentifier = Identifiers::valueAtom();
    Identifier getIdentifier = Identifiers::getAtom();
    Identifier setIdentifier = Identifiers::setAtom();

    enum class IncludeStatic : bool { No, Yes };

    unsigned index = 0;
    auto appendMembers = [&](JSScope* classScope, IncludeStatic includeStatic) {
        SymbolTable* symbolTable = classScope->symbolTable();
        if (!symbolTable)
            return;

        Vector<std::pair<RefPtr<UniquedStringImpl>, PrivateNameEntry>> members;
        {
            ConcurrentJSLocker locker(symbolTable->m_lock);
            if (!symbolTable->hasPrivateNames())
                return;
            auto privateNames = symbolTable->privateNames();
            for (auto end = privateNames.end(), iter = privateNames.begin(); iter != end; ++iter) {
                const PrivateNameEntry& entry = iter->value;
                if (!entry.isPrivateMethodOrAccessor() || entry.isStatic() != (includeStatic == IncludeStatic::Yes))
                    continue;
                members.append({ iter->key.get(), entry });
            }
        }

        std::sort(members.begin(), members.end(), [](const auto& a, const auto& b) {
            return codePointCompareLessThan(StringView(a.first.get()), StringView(b.first.get()));
        });

        for (const auto& [name, entry] : members) {
            Identifier memberIdentifier = Identifier::fromUid(vm, name.get());
            JSValue memberValue = classScope->get(globalObject, memberIdentifier);
            RETURN_IF_EXCEPTION(scope, void());

            JSObject* descriptor = constructEmptyObject(globalObject);
            descriptor->putDirect(vm, nameIdentifier, jsString(vm, memberIdentifier.string().impl()));
            if (entry.isMethod())
                descriptor->putDirect(vm, valueIdentifier, memberValue);
            else {
                JSValue getter = jsUndefined();
                JSValue setter = jsUndefined();
                if (JSObject* holder = dynamicDowncast<JSObject>(memberValue)) {
                    getter = holder->get(globalObject, Identifiers::getPrivateName());
                    RETURN_IF_EXCEPTION(scope, void());
                    setter = holder->get(globalObject, Identifiers::setPrivateName());
                    RETURN_IF_EXCEPTION(scope, void());
                }
                descriptor->putDirect(vm, getIdentifier, getter);
                descriptor->putDirect(vm, setIdentifier, setter);
            }

            result->putDirectIndex(globalObject, index++, descriptor);
            RETURN_IF_EXCEPTION(scope, void());
        }
    };

    auto scopeHasPrivateMethod = [&](SymbolTable* symbolTable, IncludeStatic includeStatic) -> bool {
        ConcurrentJSLocker locker(symbolTable->m_lock);
        if (!symbolTable->hasPrivateNames())
            return false;
        auto privateNames = symbolTable->privateNames();
        for (auto end = privateNames.end(), iter = privateNames.begin(); iter != end; ++iter) {
            if (iter->value.isPrivateMethodOrAccessor() && iter->value.isStatic() == (includeStatic == IncludeStatic::Yes))
                return true;
        }
        return false;
    };

    // Static private methods/accessors live in the class scope behind a "brand" that is the class itself.
    auto appendStaticPrivateMethods = [&](JSFunction* classConstructor) {
        for (JSScope* classScope = classConstructor->scope(); classScope; classScope = classScope->next()) {
            SymbolTable* symbolTable = classScope->symbolTable();
            if (!symbolTable || !scopeHasPrivateMethod(symbolTable, IncludeStatic::Yes))
                continue;

            JSValue classBrand = classScope->get(globalObject, Identifiers::privateClassBrandPrivateName());
            RETURN_IF_EXCEPTION(scope, void());
            if (classBrand != classConstructor)
                continue;

            appendMembers(classScope, IncludeStatic::Yes);
            RETURN_IF_EXCEPTION(scope, void());
            break;
        }
    };

    if (isDirectlyInspectingObject) {
        // When inspecting the class constructor directly.
        if (JSFunction* function = dynamicDowncast<JSFunction>(object)) {
            appendStaticPrivateMethods(function);
            RETURN_IF_EXCEPTION(scope, { });
            return result;
        }

        // When inspecting the class `prototype`, either directly or via the instance.
        JSValue classConstructorValue = object->getDirect(vm, Identifiers::constructorAtom());
        if (JSFunction* classConstructor = classConstructorValue ? dynamicDowncast<JSFunction>(classConstructorValue) : nullptr) {
            JSValue classConstructorPrototype = classConstructor->get(globalObject, Identifiers::prototypeAtom());
            RETURN_IF_EXCEPTION(scope, { });
            if (classConstructorPrototype == object) {
                appendStaticPrivateMethods(classConstructor);
                RETURN_IF_EXCEPTION(scope, { });
            }
        }
    }

    // Instance private methods/accessors live in the class scope behind a structural brand carried
    // by every instance (including instances of superclasses, via `super()`). Walk the prototype
    // chain to reach each class scope, keeping only those whose brand this object actually carries.
    MarkedVector<SymbolTable*> seenSymbolTables;
    MarkedVector<JSScope*> instanceScopes;
    for (JSValue prototype = object->getPrototypeDirect(); prototype.isObject(); prototype = asObject(prototype)->getPrototypeDirect()) {
        JSValue constructorValue = asObject(prototype)->getDirect(vm, Identifiers::constructorAtom());
        if (!constructorValue)
            continue;
        JSFunction* constructorFunction = dynamicDowncast<JSFunction>(constructorValue);
        if (!constructorFunction)
            continue;

        for (JSScope* classScope = constructorFunction->scope(); classScope; classScope = classScope->next()) {
            SymbolTable* symbolTable = classScope->symbolTable();
            if (!symbolTable || std::find(seenSymbolTables.begin(), seenSymbolTables.end(), symbolTable) != seenSymbolTables.end())
                continue;

            seenSymbolTables.append(symbolTable);

            if (!scopeHasPrivateMethod(symbolTable, IncludeStatic::No))
                continue;

            JSValue instanceBrand = classScope->get(globalObject, Identifiers::privateBrandPrivateName());
            RETURN_IF_EXCEPTION(scope, { });
            if (!instanceBrand.isSymbol())
                continue;

            if (object->hasPrivateBrand(globalObject, instanceBrand))
                instanceScopes.append(classScope);
        }
    }

    // Emit superclass members before subclass members, matching how private fields are ordered.
    for (size_t i = instanceScopes.size(); i--;) {
        appendMembers(instanceScopes[i], IncludeStatic::No);
        RETURN_IF_EXCEPTION(scope, { });
    }

    return result;
}

JSValue JSInjectedScriptHost::getInternalProperties(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = callFrame->uncheckedArgument(0);

    JSValue internalProperties = impl().getInternalProperties(vm, globalObject, value);
    RETURN_IF_EXCEPTION(scope, { });
    if (internalProperties)
        return internalProperties;

    if (JSPromise* promise = dynamicDowncast<JSPromise>(value)) {
        unsigned index = 0;
        JSArray* array = constructEmptyArray(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, JSValue());
        switch (promise->status()) {
        case JSPromise::Status::Pending:
            scope.release();
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "status"_s, jsNontrivialString(vm, "pending"_s)));
            return array;
        case JSPromise::Status::Fulfilled:
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "status"_s, jsNontrivialString(vm, "fulfilled"_s)));
            RETURN_IF_EXCEPTION(scope, JSValue());
            scope.release();
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "result"_s, promise->result()));
            return array;
        case JSPromise::Status::Rejected:
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "status"_s, jsNontrivialString(vm, "rejected"_s)));
            RETURN_IF_EXCEPTION(scope, JSValue());
            scope.release();
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "result"_s, promise->result()));
            return array;
        }
        // FIXME: <https://webkit.org/b/141664> Web Inspector: ES6: Improved Support for Promises - Promise Reactions
        RELEASE_ASSERT_NOT_REACHED();
    }

    if (JSBoundFunction* boundFunction = dynamicDowncast<JSBoundFunction>(value)) {
        unsigned index = 0;
        JSArray* array = constructEmptyArray(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, JSValue());
        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "targetFunction"_s, boundFunction->targetFunction()));
        RETURN_IF_EXCEPTION(scope, JSValue());
        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "boundThis"_s, boundFunction->boundThis()));
        RETURN_IF_EXCEPTION(scope, JSValue());
        if (boundFunction->boundArgsLength()) {
            scope.release();
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "boundArgs"_s, boundFunction->boundArgsCopy(globalObject)));
            return array;
        }
        return array;
    }
    if (JSArrowFunction* arrowFunction = dynamicDowncast<JSArrowFunction>(value)) {
        if (JSScope* jsScope = arrowFunction->scope()) {
            unsigned index = 0;
            JSArray* array = constructEmptyArray(globalObject, nullptr);
            RETURN_IF_EXCEPTION(scope, JSValue());
            JSValue thisObject = jsScope->get(globalObject, Identifiers::thisPrivateName());
            RETURN_IF_EXCEPTION(scope, JSValue());
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "boundThis"_s, thisObject));
            RETURN_IF_EXCEPTION(scope, JSValue());
            return array;
        }
    }
    if (JSRemoteFunction* remoteFunction = dynamicDowncast<JSRemoteFunction>(value)) {
        unsigned index = 0;
        JSArray* array = constructEmptyArray(globalObject, nullptr, 1);
        RETURN_IF_EXCEPTION(scope, JSValue());
        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "targetFunction"_s, remoteFunction->targetFunction()));
        RETURN_IF_EXCEPTION(scope, JSValue());

        return array;
    }

    if (ProxyObject* proxy = dynamicDowncast<ProxyObject>(value)) {
        unsigned index = 0;
        JSArray* array = constructEmptyArray(globalObject, nullptr, 2);
        RETURN_IF_EXCEPTION(scope, JSValue());
        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "target"_s, proxy->target()));
        RETURN_IF_EXCEPTION(scope, JSValue());
        scope.release();
        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "handler"_s, proxy->handler()));
        return array;
    }

    if (JSWeakObjectRef* weakRef = dynamicDowncast<JSWeakObjectRef>(value)) {
        unsigned index = 0;
        JSArray* array = constructEmptyArray(globalObject, nullptr, 1);
        RETURN_IF_EXCEPTION(scope, JSValue());
        auto* target = weakRef->deref(vm);
        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "target"_s, target ? target : jsUndefined()));
        RETURN_IF_EXCEPTION(scope, JSValue());
        return array;
    }

    if (JSFinalizationRegistry* finalizationRegistry = dynamicDowncast<JSFinalizationRegistry>(value)) {
        unsigned index = 0;
        JSArray* array = constructEmptyArray(globalObject, nullptr, 2);
        RETURN_IF_EXCEPTION(scope, JSValue());

        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "cleanupCallback"_s, finalizationRegistry->callback()));
        RETURN_IF_EXCEPTION(scope, JSValue());

        JSFinalizationRegistry::CopiedLiveRegistrations liveRegistrations;
        JSFinalizationRegistry::CopiedDeadRegistrations deadRegistrations;

        {
            Locker locker { finalizationRegistry->cellLock() };

            liveRegistrations = finalizationRegistry->liveRegistrations(locker);
            deadRegistrations = finalizationRegistry->deadRegistrations(locker);
        }

        MarkedArgumentBuffer protectedValues;
        for (auto& liveRegistration : liveRegistrations) {
            protectedValues.appendWithCrashOnOverflow(liveRegistration.target);
            protectedValues.appendWithCrashOnOverflow(liveRegistration.heldValue);
            if (liveRegistration.unregisterToken)
                protectedValues.appendWithCrashOnOverflow(liveRegistration.unregisterToken);
        }
        for (auto& deadRegistration : deadRegistrations) {
            protectedValues.appendWithCrashOnOverflow(deadRegistration.heldValue);
            if (deadRegistration.unregisterToken)
                protectedValues.appendWithCrashOnOverflow(deadRegistration.unregisterToken);
        }

        unsigned liveIndex = 0;
        JSArray* liveArray = constructEmptyArray(globalObject, nullptr, liveRegistrations.size());
        RETURN_IF_EXCEPTION(scope, JSValue());

        for (auto&& liveRegistration : WTF::move(liveRegistrations)) {
            JSObject* registrationObject = constructEmptyObject(globalObject);
            registrationObject->putDirect(vm, Identifiers::targetAtom(), liveRegistration.target);
            registrationObject->putDirect(vm, Identifiers::heldValueAtom(), liveRegistration.heldValue);
            if (liveRegistration.unregisterToken)
                registrationObject->putDirect(vm, Identifiers::unregisterTokenAtom(), liveRegistration.unregisterToken);
            liveArray->putDirectIndex(globalObject, liveIndex++, registrationObject);
            RETURN_IF_EXCEPTION(scope, JSValue());
        }

        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "live"_s, liveArray));
        RETURN_IF_EXCEPTION(scope, JSValue());

        unsigned deadIndex = 0;
        JSArray* deadArray = constructEmptyArray(globalObject, nullptr, deadRegistrations.size());
        RETURN_IF_EXCEPTION(scope, JSValue());

        for (auto&& deadRegistration : WTF::move(deadRegistrations)) {
            JSObject* registrationObject = constructEmptyObject(globalObject);
            registrationObject->putDirect(vm, Identifiers::heldValueAtom(), deadRegistration.heldValue);
            if (deadRegistration.unregisterToken)
                registrationObject->putDirect(vm, Identifiers::unregisterTokenAtom(), deadRegistration.unregisterToken);
            deadArray->putDirectIndex(globalObject, deadIndex++, registrationObject);
            RETURN_IF_EXCEPTION(scope, JSValue());
        }

        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "dead"_s, deadArray));
        RETURN_IF_EXCEPTION(scope, JSValue());

        return array;
    }

    if (JSObject* iteratorObject = dynamicDowncast<JSObject>(value)) {
        auto toString = [&] (IterationKind kind) {
            switch (kind) {
            case IterationKind::Keys:
                return jsNontrivialString(vm, "keys"_s);
            case IterationKind::Values:
                return jsNontrivialString(vm, "values"_s);
            case IterationKind::Entries:
                return jsNontrivialString(vm, "entries"_s);
            }
            return jsNontrivialString(vm, ""_s);
        };
        
        if (auto* arrayIterator = dynamicDowncast<JSArrayIterator>(iteratorObject)) {
            JSValue iteratedValue = arrayIterator->iteratedObject();
            IterationKind kind = arrayIterator->kind();

            unsigned index = 0;
            JSArray* array = constructEmptyArray(globalObject, nullptr, 2);
            RETURN_IF_EXCEPTION(scope, JSValue());
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "array"_s, iteratedValue));
            RETURN_IF_EXCEPTION(scope, JSValue());
            scope.release();
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "kind"_s, toString(kind)));
            return array;
        }

        if (auto* mapIterator = dynamicDowncast<JSMapIterator>(iteratorObject)) {
            JSValue iteratedValue = mapIterator->iteratedObject();
            IterationKind kind = mapIterator->kind();

            unsigned index = 0;
            JSArray* array = constructEmptyArray(globalObject, nullptr, 2);
            RETURN_IF_EXCEPTION(scope, JSValue());
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "map"_s, iteratedValue));
            RETURN_IF_EXCEPTION(scope, JSValue());
            scope.release();
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "kind"_s, toString(kind)));
            return array;
        }

        if (auto* setIterator = dynamicDowncast<JSSetIterator>(iteratorObject)) {
            JSValue iteratedValue = setIterator->iteratedObject();
            IterationKind kind = setIterator->kind();

            unsigned index = 0;
            JSArray* array = constructEmptyArray(globalObject, nullptr, 2);
            RETURN_IF_EXCEPTION(scope, JSValue());
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "set"_s, iteratedValue));
            RETURN_IF_EXCEPTION(scope, JSValue());
            scope.release();
            array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "kind"_s, toString(kind)));
            return array;
        }
    }

    if (JSStringIterator* stringIterator = dynamicDowncast<JSStringIterator>(value)) {
        unsigned index = 0;
        JSArray* array = constructEmptyArray(globalObject, nullptr, 1);
        RETURN_IF_EXCEPTION(scope, JSValue());
        scope.release();
        array->putDirectIndex(globalObject, index++, constructInternalProperty(globalObject, "string"_s, stringIterator->iteratedString()));
        return array;
    }

    return jsUndefined();
}

JSValue JSInjectedScriptHost::proxyTargetValue(CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    JSValue value = callFrame->uncheckedArgument(0);
    ProxyObject* proxy = dynamicDowncast<ProxyObject>(value);
    if (!proxy)
        return jsUndefined();

    JSObject* target = proxy->target();
    while (ProxyObject* proxy = dynamicDowncast<ProxyObject>(target))
        target = proxy->target();

    return target;
}

JSValue JSInjectedScriptHost::weakRefTargetValue(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    JSValue value = callFrame->uncheckedArgument(0);
    JSWeakObjectRef* weakRef = dynamicDowncast<JSWeakObjectRef>(value);
    if (!weakRef)
        return jsUndefined();

    VM& vm = globalObject->vm();
    JSCell* target = weakRef->deref(vm);
    while (JSWeakObjectRef* weakRef = dynamicDowncast<JSWeakObjectRef>(target))
        target = weakRef->deref(vm);
    return target ? target : jsUndefined();
}

JSValue JSInjectedScriptHost::weakMapSize(JSGlobalObject*, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    JSValue value = callFrame->uncheckedArgument(0);
    JSWeakMap* weakMap = dynamicDowncast<JSWeakMap>(value);
    if (!weakMap)
        return jsUndefined();

    return jsNumber(weakMap->size());
}

JSValue JSInjectedScriptHost::weakMapEntries(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* weakMap = dynamicDowncast<JSWeakMap>(callFrame->uncheckedArgument(0));
    if (!weakMap)
        return jsUndefined();

    MarkedArgumentBuffer buffer;
    auto fetchCount = callFrame->argument(1).toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    weakMap->takeSnapshot(buffer, clampTo<unsigned>(fetchCount));
    ASSERT(!buffer.hasOverflowed());

    JSArray* array = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, JSValue());

    for (unsigned index = 0; index < buffer.size(); index += 2) {
        JSObject* entry = constructEmptyObject(globalObject);
        entry->putDirect(vm, Identifiers::keyAtom(), buffer.at(index));
        entry->putDirect(vm, Identifiers::valueAtom(), buffer.at(index + 1));
        array->putDirectIndex(globalObject, index / 2, entry);
        RETURN_IF_EXCEPTION(scope, JSValue());
    }

    return array;
}

JSValue JSInjectedScriptHost::weakSetSize(JSGlobalObject*, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    JSValue value = callFrame->uncheckedArgument(0);
    JSWeakSet* weakSet = dynamicDowncast<JSWeakSet>(value);
    if (!weakSet)
        return jsUndefined();

    return jsNumber(weakSet->size());
}

JSValue JSInjectedScriptHost::weakSetEntries(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* weakSet = dynamicDowncast<JSWeakSet>(callFrame->uncheckedArgument(0));
    if (!weakSet)
        return jsUndefined();

    MarkedArgumentBuffer buffer;
    auto fetchCount = callFrame->argument(1).toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    weakSet->takeSnapshot(buffer, clampTo<unsigned>(fetchCount));
    ASSERT(!buffer.hasOverflowed());

    JSArray* array = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, JSValue());

    for (unsigned index = 0; index < buffer.size(); ++index) {
        JSObject* entry = constructEmptyObject(globalObject);
        entry->putDirect(vm, Identifiers::valueAtom(), buffer.at(index));
        array->putDirectIndex(globalObject, index, entry);
        RETURN_IF_EXCEPTION(scope, JSValue());
    }

    return array;
}

static JSObject* cloneArrayIteratorObject(JSGlobalObject* globalObject, VM& vm, JSArrayIterator* iteratorObject)
{
    JSArrayIterator* clone = JSArrayIterator::create(vm, globalObject->arrayIteratorStructure(), iteratorObject->iteratedObject(), iteratorObject->internalField(JSArrayIterator::Field::Kind).get());
    clone->setIndex(iteratorObject->index());
    return clone;
}

static JSObject* cloneMapIteratorObject(JSGlobalObject* globalObject, VM& vm, JSMapIterator* iteratorObject)
{
    JSMapIterator* clone = JSMapIterator::create(vm, globalObject->mapIteratorStructure(), iteratorObject->iteratedObject(), iteratorObject->kind());
    clone->internalField(JSMapIterator::Field::Entry).set(vm, clone, iteratorObject->internalField(JSMapIterator::Field::Entry).get());
    return clone;
}

static JSObject* cloneSetIteratorObject(JSGlobalObject* globalObject, VM& vm, JSSetIterator* iteratorObject)
{
    JSSetIterator* clone = JSSetIterator::create(vm, globalObject->setIteratorStructure(), iteratorObject->iteratedObject(), iteratorObject->kind());
    clone->internalField(JSSetIterator::Field::Entry).set(vm, clone, iteratorObject->internalField(JSSetIterator::Field::Entry).get());
    return clone;
}

JSValue JSInjectedScriptHost::iteratorEntries(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue iterator;
    JSValue value = callFrame->uncheckedArgument(0);
    if (JSStringIterator* stringIterator = dynamicDowncast<JSStringIterator>(value)) {
        if (globalObject->isStringPrototypeIteratorProtocolFastAndNonObservable())
            iterator = stringIterator->clone(globalObject);
    } else if (JSObject* iteratorObject = dynamicDowncast<JSObject>(value)) {
        if (auto* arrayIterator = dynamicDowncast<JSArrayIterator>(iteratorObject)) {
            JSObject* iteratedObject = arrayIterator->iteratedObject();
            if (isJSArray(iteratedObject)) {
                JSArray* array = uncheckedDowncast<JSArray>(iteratedObject);
                if (array->isIteratorProtocolFastAndNonObservable())
                    iterator = cloneArrayIteratorObject(globalObject, vm, arrayIterator);
            } else if (TypeInfo::isArgumentsType(iteratedObject->type())) {
                if (globalObject->isArrayPrototypeIteratorProtocolFastAndNonObservable())
                    iterator = cloneArrayIteratorObject(globalObject, vm, arrayIterator);
            }
        } else if (auto* mapIterator = dynamicDowncast<JSMapIterator>(iteratorObject)) {
            if (mapIterator->iteratedObject()->isIteratorProtocolFastAndNonObservable()) {
                iterator = cloneMapIteratorObject(globalObject, vm, mapIterator);
                RETURN_IF_EXCEPTION(scope, { });
            }
        } else if (auto* setIterator = dynamicDowncast<JSSetIterator>(iteratorObject)) {
            if (setIterator->iteratedObject()->isIteratorProtocolFastAndNonObservable()) {
                iterator = cloneSetIteratorObject(globalObject, vm, setIterator);
                RETURN_IF_EXCEPTION(scope, { });
            }
        }
    }
    RETURN_IF_EXCEPTION(scope, { });
    if (!iterator)
        return jsUndefined();

    IterationRecord iterationRecord = { iterator, iterator.get(globalObject, Identifiers::nextAtom()) };
    RETURN_IF_EXCEPTION(scope, { });

    unsigned numberToFetch = 5;
    JSValue numberToFetchArg = callFrame->argument(1);
    double fetchDouble = numberToFetchArg.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (fetchDouble >= 0)
        numberToFetch = clampTo<unsigned>(fetchDouble);

    JSArray* array = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });

    for (unsigned i = 0; i < numberToFetch; ++i) {
        JSValue next = iteratorStep(globalObject, iterationRecord);
        if (scope.exception()) [[unlikely]]
            break;
        if (next.isFalse())
            break;

        JSValue nextValue = iteratorValue(globalObject, next);
        RETURN_IF_EXCEPTION(scope, { });

        JSObject* entry = constructEmptyObject(globalObject);
        entry->putDirect(vm, Identifiers::valueAtom(), nextValue);
        array->putDirectIndex(globalObject, i, entry);
        if (scope.exception()) [[unlikely]] {
            scope.release();
            iteratorClose(globalObject, iterationRecord.iterator);
            break;
        }
    }

    return array;
}

static bool checkForbiddenPrototype(JSGlobalObject* globalObject, JSValue value, JSValue proto)
{
    if (value == proto)
        return true;

    // Check that the prototype chain of proto hasn't been modified to include value.
    return JSObject::defaultHasInstance(globalObject, proto, value);
}

JSValue JSInjectedScriptHost::queryInstances(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue prototypeOrConstructor = callFrame->uncheckedArgument(0);
    if (!prototypeOrConstructor.isObject())
        return throwTypeError(globalObject, scope, "queryInstances first argument must be an object."_s);

    JSObject* object = asObject(prototypeOrConstructor);
    if (object->inherits<ProxyObject>())
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with a Proxy."_s);

    JSValue prototype = object;

    PropertySlot prototypeSlot(object, PropertySlot::InternalMethodType::VMInquiry, &vm);
    if (object->getPropertySlot(globalObject, Identifiers::prototypeAtom(), prototypeSlot)) {
        RETURN_IF_EXCEPTION(scope, { });
        if (prototypeSlot.isValue()) {
            JSValue prototypeValue = prototypeSlot.getValue(globalObject, Identifiers::prototypeAtom());
            if (prototypeValue.isObject()) {
                prototype = prototypeValue;
                object = asObject(prototype);
            }
        }
    }
    prototypeSlot.disallowVMEntry.reset();

    if (object->inherits<ProxyObject>() || prototype.inherits<ProxyObject>())
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with a Proxy."_s);

    // FIXME: implement a way of distinguishing between internal and user-created objects.
    if (checkForbiddenPrototype(globalObject, object, globalObject->objectPrototype()))
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with Object."_s);
    if (checkForbiddenPrototype(globalObject, object, globalObject->functionPrototype()))
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with Function."_s);
    if (checkForbiddenPrototype(globalObject, object, globalObject->arrayPrototype()))
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with Array."_s);
    if (checkForbiddenPrototype(globalObject, object, globalObject->mapPrototype()))
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with Map."_s);
    if (checkForbiddenPrototype(globalObject, object, globalObject->jsSetPrototype()))
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with Set."_s);
    if (checkForbiddenPrototype(globalObject, object, globalObject->promisePrototype()))
        return throwTypeError(globalObject, scope, "queryInstances cannot be called with Promise."_s);

    sanitizeStackForVM(vm);
    vm.heap.collectNow(Sync, CollectionScope::Full);

    JSArray* array = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });

    {
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.objectSpace().forEachLiveCell(iterationScope, [&] (HeapCell* cell, HeapCell::Kind kind) {
            if (!isJSCellKind(kind))
                return IterationStatus::Continue;

            JSValue value(static_cast<JSCell*>(cell));
            if (value.inherits<ProxyObject>())
                return IterationStatus::Continue;

            bool isInstance = JSObject::defaultHasInstance(globalObject, value, prototype);
            RETURN_IF_EXCEPTION(scope, IterationStatus::Done);
            if (isInstance) {
                array->putDirectIndex(globalObject, array->length(), value);
                RETURN_IF_EXCEPTION(scope, IterationStatus::Done);
            }

            return IterationStatus::Continue;
        });
    }
    RETURN_IF_EXCEPTION(scope, { });

    return array;
}

class HeapHolderFinder final : public HeapAnalyzer {
    WTF_MAKE_TZONE_ALLOCATED(HeapHolderFinder);
public:
    HeapHolderFinder(HeapProfiler& profiler, JSCell* target)
        : HeapAnalyzer()
        , m_target(target)
    {
        ASSERT(!profiler.activeHeapAnalyzer());
        profiler.setActiveHeapAnalyzer(this);
        profiler.vm().heap.collectNow(Sync, CollectionScope::Full);
        profiler.setActiveHeapAnalyzer(nullptr);

        HashSet<JSCell*> queue;

        // Filter `m_holders` based on whether they're reachable from a non-Debugger root.
        HashSet<JSCell*> visited;
        for (auto* root : m_rootsToInclude)
            queue.add(root);
        while (auto* from = queue.takeAny()) {
            if (m_rootsToIgnore.contains(from))
                continue;
            if (!visited.add(from).isNewEntry)
                continue;
            for (auto* to : m_successors.get(from))
                queue.add(to);
        }

        // If a known holder is not an object, also consider all of the holder's holders.
        for (auto* holder : m_holders)
            queue.add(holder);
        while (auto* holder = queue.takeAny()) {
            if (holder->isObject())
                continue;

            for (auto* from : m_predecessors.get(holder)) {
                if (!m_holders.contains(from)) {
                    m_holders.add(from);
                    queue.add(from);
                }
            }
        }

        m_holders.removeIf([&] (auto* holder) {
            return !holder->isObject() || !visited.contains(holder);
        });
    }

    NODELETE HashSet<JSCell*>& holders() LIFETIME_BOUND { return m_holders; }

    void analyzeEdge(JSCell* from, JSCell* to, RootMarkReason reason) final
    {
        ASSERT(to);
        ASSERT(to->vm().heapProfiler()->activeHeapAnalyzer() == this);

        Locker locker { m_mutex };

        if (from && from != to) {
            m_successors.ensure(from, [] {
                return HashSet<JSCell*>();
            }).iterator->value.add(to);

            m_predecessors.ensure(to, [] {
                return HashSet<JSCell*>();
            }).iterator->value.add(from);

            if (to == m_target)
                m_holders.add(from);
        }

        if (reason == RootMarkReason::Debugger)
            m_rootsToIgnore.add(to);
        else if (!from || reason != RootMarkReason::None)
            m_rootsToInclude.add(to);
    }
    void analyzePropertyNameEdge(JSCell* from, JSCell* to, UniquedStringImpl*) final { analyzeEdge(from, to, RootMarkReason::None); }
    void analyzeVariableNameEdge(JSCell* from, JSCell* to, UniquedStringImpl*) final { analyzeEdge(from, to, RootMarkReason::None); }
    void analyzeIndexEdge(JSCell* from, JSCell* to, uint32_t) final { analyzeEdge(from, to, RootMarkReason::None); }

    void analyzeNode(JSCell*) final { }
    void setOpaqueRootReachabilityReasonForCell(JSCell*, ASCIILiteral) final { }
    void setWrappedObjectForCell(JSCell*, void*) final { }
    void setLabelForCell(JSCell*, const String&) final { }

#ifndef NDEBUG
    void dump(PrintStream& out) const
    {
        Indentation<4> indent;

        HashSet<JSCell*> visited;

        Function<void(JSCell*)> visit = [&] (auto* from) {
            auto isFirstVisit = visited.add(from).isNewEntry;

            out.print(makeString(indent));

            out.print("[ "_s);
            if (from == m_target)
                out.print("T "_s);
            if (m_holders.contains(from))
                out.print("H "_s);
            if (m_rootsToIgnore.contains(from))
                out.print("- "_s);
            else if (m_rootsToInclude.contains(from))
                out.print("+ "_s);
            if (!isFirstVisit)
                out.print("V "_s);
            out.print("] "_s);

            from->dump(out);

            out.println();

            if (isFirstVisit) {
                IndentationScope<4> scope(indent);
                for (auto* to : m_successors.get(from))
                    visit(to);
            }
        };

        for (auto* from : m_rootsToInclude)
            visit(from);
    }
#endif

private:
    Lock m_mutex;
    HashMap<JSCell*, HashSet<JSCell*>> m_predecessors;
    HashMap<JSCell*, HashSet<JSCell*>> m_successors;
    HashSet<JSCell*> m_rootsToInclude;
    HashSet<JSCell*> m_rootsToIgnore;
    HashSet<JSCell*> m_holders;
    const JSCell* m_target;
};

WTF_MAKE_TZONE_ALLOCATED_IMPL(HeapHolderFinder);

JSValue JSInjectedScriptHost::queryHolders(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (callFrame->argumentCount() < 1)
        return jsUndefined();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue target = callFrame->uncheckedArgument(0);
    if (!target.isObject())
        return throwTypeError(globalObject, scope, "queryHolders first argument must be an object."_s);

    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });

    {
        DeferGC deferGC(vm);
        PreventCollectionScope preventCollectionScope(vm.heap);
        sanitizeStackForVM(vm);

        HeapHolderFinder holderFinder(vm.ensureHeapProfiler(), target.asCell());

        auto holders = copyToVector(holderFinder.holders());
        std::ranges::sort(holders);
        for (auto* holder : holders) {
            result->putDirectIndex(globalObject, result->length(), holder);
            RETURN_IF_EXCEPTION(scope, { });
        }
    }

    return result;
}

Structure* JSInjectedScriptHost::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

} // namespace Inspector
