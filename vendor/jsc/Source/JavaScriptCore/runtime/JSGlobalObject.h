/*
 *  Copyright (C) 2007 Eric Seidel <eric@webkit.org>
 *  Copyright (C) 2007-2025 Apple Inc. All rights reserved.
 *  Copyright (C) 2024 Sosuke Suzuki <aosukeke@gmail.com>.
 *  Copyright (C) 2024 Tetsuharu Ohzeki <tetsuharu.ohzeki@gmail.com>.
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Library General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Library General Public License for more details.
 *
 *  You should have received a copy of the GNU Library General Public License
 *  along with this library; see the file COPYING.LIB.  If not, write to
 *  the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 *  Boston, MA 02110-1301, USA.
 *
 */

#pragma once

#include <JavaScriptCore/DeferredWorkTimer.h>
#include <JavaScriptCore/JSSegmentedVariableObject.h>
#include <JavaScriptCore/LazyClassStructure.h>
#include <JavaScriptCore/Microtask.h>
#include <JavaScriptCore/RegExpGlobalData.h>
#include <JavaScriptCore/RuntimeFlags.h>
#include <JavaScriptCore/SourceTaintedness.h>
#include <JavaScriptCore/StructureCache.h>
#include <JavaScriptCore/Watchpoint.h>
#include <JavaScriptCore/WeakGCMap.h>
#include <JavaScriptCore/WeakGCSet.h>
#if USE(BUN_JSC_ADDITIONS)
#include <JavaScriptCore/InternalFieldTuple.h>
#endif
#include <wtf/FixedVector.h>
#include <wtf/RetainPtr.h>
#include <wtf/WeakPtr.h>
#include <wtf/WeakRandom.h>

struct OpaqueJSClass;
struct OpaqueJSClassContextData;

#if JSC_OBJC_API_ENABLED
OBJC_CLASS JSWrapperMap;
void invalidateWrapperMap(JSWrapperMap*); // Defined in JSWrapperMap.mm.
#endif

namespace Inspector {
class JSGlobalObjectInspectorController;
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class AbstractModuleSourceConstructor;
class AbstractModuleSourcePrototype;
class ArrayAllocationProfile;
class ArrayConstructor;
class ArrayIteratorPrototype;
class ArrayPrototype;
class AsyncFunctionPrototype;
class AsyncFromSyncIteratorPrototype;
class AsyncGeneratorFunctionPrototype;
class AsyncGeneratorPrototype;
class AsyncIteratorPrototype;
class ChainedWatchpoint;
class ConsoleClient;
class Debugger;
class FunctionConstructor;
class FunctionPrototype;
class GeneratorFunctionPrototype;
class GeneratorPrototype;
class GetterSetter;
class ImportMap;
class IntlCollator;
class IntlDateTimeFormat;
class IntlNumberFormat;
class JSArrayBuffer;
class JSCallee;
class JSCustomGetterFunction;
class JSCustomSetterFunction;
class JSGlobalObjectDebuggable;
class JSIterator;
class JSIteratorConstructor;
class JSIteratorHelperPrototype;
class JSIteratorPrototype;
class JSMapIterator;
class JSModuleLoader;
class JSModuleRecord;
class JSPromise;
class JSPromiseConstructor;
class JSPromisePrototype;
class JSPromiseReaction;
class JSSetIterator;
class JSTypedArrayViewConstructor;
class JSTypedArrayViewPrototype;
class MapIteratorPrototype;
class MapPrototype;
class Microtask;
class MicrotaskQueue;
class ModuleProgramExecutable;
class NullGetterFunction;
class NullSetterFunction;
class ObjectAdaptiveStructureWatchpoint;
class ObjectConstructor;
class ObjectPropertyCondition;
class ObjectPrototype;
class QueuedTask;
class RegExpConstructor;
class RegExpPrototype;
class RegExpStringIteratorPrototype;
class SetIteratorPrototype;
class SetPrototype;
class ShadowRealmConstructor;
class ShadowRealmPrototype;
class SourceCodeKey;
class SourceOrigin;
class StringConstructor;
class SymbolTable;
class WrapperMap;
class WrapForValidIteratorPrototype;

#if USE(BUN_JSC_ADDITIONS)
namespace FFI {
class FFIContext;
} // namespace FFI
#endif

enum class ArrayBufferSharingMode : bool;
enum class CodeGenerationMode : uint8_t;
enum class ErrorType : uint8_t;
enum class LinkTimeConstant : int32_t;
enum class FunctionConstructionMode : uint8_t;
enum class JSPromiseRejectionOperation : unsigned;
enum class ModulePhase : uint8_t;

struct GlobalObjectMethodTable;

template<typename Watchpoint> class ObjectPropertyChangeAdaptiveWatchpoint;

enum class JSCJSGlobalObjectSignpostIdentifierType { };
using JSCJSGlobalObjectSignpostIdentifier = AtomicObjectIdentifier<JSCJSGlobalObjectSignpostIdentifierType>;

enum class ScriptExecutionStatus {
    Running,
    Suspended,
    Stopped,
};

enum class BindingCreationContext : bool { Global, Eval };

enum class CompilationType {
    Function,
    DirectEval,
    IndirectEval,
};

enum class TrustedTypesEnforcement {
    None,
    ReportOnly,
    Enforced,
    EnforcedWithEvalEnabled
};

constexpr bool typeExposedByDefault = true;

#define DEFINE_STANDARD_BUILTIN(macro, upperName, lowerName) macro(upperName, lowerName, lowerName, JS ## upperName, upperName, object, typeExposedByDefault)

#define FOR_EACH_SIMPLE_BUILTIN_TYPE_WITH_CONSTRUCTOR(macro) \
    macro(String, string, stringObject, StringObject, String, object, typeExposedByDefault) \
    macro(JSPromise, promise, promise, JSPromise, Promise, object, typeExposedByDefault) \
    macro(BigInt, bigInt, bigIntObject, BigIntObject, BigInt, object, typeExposedByDefault) \
    macro(Symbol, symbol, symbolObject, SymbolObject, Symbol, object, typeExposedByDefault) \


#define FOR_EACH_BUILTIN_DERIVED_ITERATOR_TYPE(macro) \
    macro(StringIterator, stringIterator, stringIterator, JSStringIterator, StringIterator, iterator, typeExposedByDefault) \

#define FOR_EACH_SIMPLE_BUILTIN_TYPE(macro) \
    FOR_EACH_SIMPLE_BUILTIN_TYPE_WITH_CONSTRUCTOR(macro) \

#define FOR_EACH_LAZY_BUILTIN_TYPE_WITH_DECLARATION(macro) \
    macro(Boolean, boolean, booleanObject, BooleanObject, Boolean, object, typeExposedByDefault) \
    macro(Date, date, date, DateInstance, Date, object, typeExposedByDefault) \
    macro(Error, error, error, ErrorInstance, Error, object, typeExposedByDefault) \
    macro(Map, map, map, JSMap, Map, object, typeExposedByDefault) \
    macro(Number, number, numberObject, NumberObject, Number, object, typeExposedByDefault) \
    macro(Set, set, set, JSSet, Set, object, typeExposedByDefault) \
    DEFINE_STANDARD_BUILTIN(macro, WeakMap, weakMap) \
    DEFINE_STANDARD_BUILTIN(macro, WeakSet, weakSet) \
    macro(WeakObjectRef, weakObjectRef, weakObjectRef, JSWeakObjectRef, WeakRef, object, typeExposedByDefault) \
    macro(FinalizationRegistry, finalizationRegistry, finalizationRegistry, JSFinalizationRegistry, FinalizationRegistry, object, typeExposedByDefault) \

#define FOR_EACH_LAZY_BUILTIN_TYPE(macro) \
    FOR_EACH_LAZY_BUILTIN_TYPE_WITH_DECLARATION(macro) \
    macro(JSArrayBuffer, arrayBuffer, arrayBuffer, JSArrayBuffer, ArrayBuffer, object, typeExposedByDefault) \

#if ENABLE(WEBASSEMBLY)
#define FOR_EACH_WEBASSEMBLY_CONSTRUCTOR_TYPE(macro) \
    macro(WebAssemblyCompileError, webAssemblyCompileError, webAssemblyCompileError, ErrorInstance,             CompileError, error,  typeExposedByDefault) \
    macro(WebAssemblyException,    webAssemblyException,    webAssemblyException,    JSWebAssemblyException,    Exception,    object, typeExposedByDefault) \
    macro(WebAssemblyGlobal,       webAssemblyGlobal,       webAssemblyGlobal,       JSWebAssemblyGlobal,       Global,       object, typeExposedByDefault) \
    macro(WebAssemblyInstance,     webAssemblyInstance,     webAssemblyInstance,     JSWebAssemblyInstance,     Instance,     object, typeExposedByDefault) \
    macro(WebAssemblyLinkError,    webAssemblyLinkError,    webAssemblyLinkError,    ErrorInstance,             LinkError,    error,  typeExposedByDefault) \
    macro(WebAssemblyMemory,       webAssemblyMemory,       webAssemblyMemory,       JSWebAssemblyMemory,       Memory,       object, typeExposedByDefault) \
    macro(WebAssemblyModule,       webAssemblyModule,       webAssemblyModule,       JSWebAssemblyModule,       Module,       webAssemblyModuleBase, typeExposedByDefault) \
    macro(WebAssemblyRuntimeError, webAssemblyRuntimeError, webAssemblyRuntimeError, ErrorInstance,             RuntimeError, error,  typeExposedByDefault) \
    macro(WebAssemblySuspendError, webAssemblySuspendError, webAssemblySuspendError, ErrorInstance,             SuspendError, error,  typeExposedByDefault) \
    macro(WebAssemblySuspending,   webAssemblySuspending,   webAssemblySuspending,   JSWebAssemblySuspendingWrapper, Suspending, object, typeExposedByDefault) \
    macro(WebAssemblyTable,        webAssemblyTable,        webAssemblyTable,        JSWebAssemblyTable,        Table,        object, typeExposedByDefault) \
    macro(WebAssemblyTag,          webAssemblyTag,          webAssemblyTag,          JSWebAssemblyTag,          Tag,          object, typeExposedByDefault) 
#else
#define FOR_EACH_WEBASSEMBLY_CONSTRUCTOR_TYPE(macro)
#endif // ENABLE(WEBASSEMBLY)

#define DECLARE_SIMPLE_BUILTIN_TYPE(capitalName, lowerName, properName, instanceType, jsName, prototypeBase, featureFlag) \
    class JS ## capitalName; \
    class capitalName ## Prototype; \
    class capitalName ## Constructor;

FOR_EACH_SIMPLE_BUILTIN_TYPE(DECLARE_SIMPLE_BUILTIN_TYPE)
FOR_EACH_LAZY_BUILTIN_TYPE_WITH_DECLARATION(DECLARE_SIMPLE_BUILTIN_TYPE)
FOR_EACH_BUILTIN_DERIVED_ITERATOR_TYPE(DECLARE_SIMPLE_BUILTIN_TYPE)
FOR_EACH_WEBASSEMBLY_CONSTRUCTOR_TYPE(DECLARE_SIMPLE_BUILTIN_TYPE)

#undef DECLARE_SIMPLE_BUILTIN_TYPE

#if ENABLE(AOT)
namespace AOT {
struct Instance;
}
#endif

class JSGlobalObject : public JSSegmentedVariableObject {
private:
    // m_vm must be a pointer (instead of a reference) because the JSCLLIntOffsetsExtractor
    // cannot handle it being a reference.
    VM* const m_vm;
#if ENABLE(AOT)
    AOT::Instance* m_aotInstance { nullptr };
    AOT::Instance* m_aotTableInstance { nullptr };
    // The object that node:vm contextified. The class of node:vm's global objects visits it.
    JSObject* m_contextifiedObject { nullptr };
    JS_EXPORT_PRIVATE void didChangeMicrotaskQueueing();
#endif
    Debugger* m_debugger { nullptr };
    QueuedTaskResult m_microtaskRunnability { QueuedTaskResult::Executed };
    bool m_associatedContextIsFullyActive { true };
    bool m_canFastQueueMicrotask { true };
    bool m_typedArraysInterceptIndexedStores { false };
    bool m_prototypesThatCanChangeInterceptIndexedAccesses { false };
    Ref<MicrotaskQueue> m_microtaskQueue;

    ALWAYS_INLINE void updateCanFastQueueMicrotask()
    {
        m_canFastQueueMicrotask = m_associatedContextIsFullyActive && !m_debugger;
#if ENABLE(AOT)
        if (m_vm->hasCompiledCode())
            didChangeMicrotaskQueueing();
#endif
    }

// Our hashtable code-generator tries to access these properties, so we make them public.
// However, we'd like it better if they could be protected.
public:
    template<typename T> using Initializer = typename LazyProperty<JSGlobalObject, T>::Initializer;

    WriteBarrier<JSObject> m_globalThis;

    WriteBarrier<JSGlobalLexicalEnvironment> m_globalLexicalEnvironment;
    WriteBarrier<JSScope> m_globalScopeExtension;
    WriteBarrier<JSCallee> m_globalCallee;
    WriteBarrier<JSCallee> m_zombieFrameCallee;
    WriteBarrier<JSCallee> m_evalCallee;

    LazyClassStructure m_evalErrorStructure;
    LazyClassStructure m_rangeErrorStructure;
    LazyClassStructure m_referenceErrorStructure;
    LazyClassStructure m_syntaxErrorStructure;
    LazyClassStructure m_typeErrorStructure;
    LazyClassStructure m_URIErrorStructure;
    LazyClassStructure m_aggregateErrorStructure;
    LazyClassStructure m_suppressedErrorStructure;

    WriteBarrier<ObjectConstructor> m_objectConstructor;
    WriteBarrier<ArrayConstructor> m_arrayConstructor;
    WriteBarrier<ShadowRealmConstructor> m_shadowRealmConstructor;
    WriteBarrier<RegExpConstructor> m_regExpConstructor;
    WriteBarrier<FunctionConstructor> m_functionConstructor;
    WriteBarrier<JSPromiseConstructor> m_promiseConstructor;
    WriteBarrier<JSIteratorConstructor> m_iteratorConstructor;
    WriteBarrier<StringConstructor> m_stringConstructor;

    LazyProperty<JSGlobalObject, IntlCollator> m_defaultCollator;
    LazyProperty<JSGlobalObject, IntlDateTimeFormat> m_defaultDateTimeFormat;
    LazyProperty<JSGlobalObject, IntlDateTimeFormat> m_defaultDateFormat;
    LazyProperty<JSGlobalObject, IntlDateTimeFormat> m_defaultTimeFormat;
    LazyProperty<JSGlobalObject, IntlNumberFormat> m_defaultNumberFormat;
    LazyProperty<JSGlobalObject, Structure> m_collatorStructure;
    LazyProperty<JSGlobalObject, Structure> m_displayNamesStructure;
    LazyProperty<JSGlobalObject, Structure> m_durationFormatStructure;
    LazyProperty<JSGlobalObject, Structure> m_listFormatStructure;
    LazyProperty<JSGlobalObject, Structure> m_localeStructure;
    LazyProperty<JSGlobalObject, Structure> m_pluralRulesStructure;
    LazyProperty<JSGlobalObject, Structure> m_relativeTimeFormatStructure;
    LazyProperty<JSGlobalObject, Structure> m_segmentIteratorStructure;
    LazyProperty<JSGlobalObject, Structure> m_segmenterStructure;
    LazyProperty<JSGlobalObject, Structure> m_segmentsStructure;
    LazyProperty<JSGlobalObject, Structure> m_segmentDataObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_segmentDataObjectWithIsWordLikeStructure;
    LazyProperty<JSGlobalObject, Structure> m_intlPartObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_intlPartObjectWithSourceStructure;
    LazyProperty<JSGlobalObject, Structure> m_intlPartObjectWithUnitStructure;
    LazyProperty<JSGlobalObject, Structure> m_intlPartObjectWithUnitAndSourceStructure;
    LazyClassStructure m_dateTimeFormatStructure;
    LazyClassStructure m_numberFormatStructure;

    // Cached collator object for String#localeCompare
    WriteBarrier<IntlCollator> m_cachedLocaleCompareCollator;
    String m_cachedLocaleCompareCollatorLocale;
    uint64_t m_cachedLocaleCompareCollatorLanguagesEpoch { 0 };

    WriteBarrier<IntlNumberFormat> m_cachedToLocaleStringNumberFormat;
    String m_cachedToLocaleStringNumberFormatLocale;
    uint64_t m_cachedToLocaleStringNumberFormatLanguagesEpoch { 0 };

    LazyClassStructure m_durationStructure;
    LazyClassStructure m_instantStructure;
    LazyClassStructure m_plainDateStructure;
    LazyClassStructure m_plainDateTimeStructure;
    LazyClassStructure m_plainMonthDayStructure;
    LazyClassStructure m_plainTimeStructure;
    LazyClassStructure m_plainYearMonthStructure;
    LazyClassStructure m_zonedDateTimeStructure;

    WriteBarrier<NullGetterFunction> m_nullGetterFunction;
    WriteBarrier<NullSetterFunction> m_nullSetterFunction;
    WriteBarrier<NullSetterFunction> m_nullSetterStrictFunction;

    LazyProperty<JSGlobalObject, JSFunction> m_parseIntFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_parseFloatFunction;

    LazyProperty<JSGlobalObject, JSFunction> m_objectProtoToStringFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_arrayProtoToStringFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_arrayProtoValuesFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_asyncFromSyncIteratorProtoNextFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_mapProtoEntriesFunction;
    LazyProperty<JSGlobalObject, JSMapIterator> m_exhaustedMapIterator;
    LazyProperty<JSGlobalObject, JSSetIterator> m_exhaustedSetIterator;
    LazyProperty<JSGlobalObject, JSFunction> m_setProtoValuesFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_stringProtoSymbolIteratorFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_numberProtoToStringFunction;
    LazyProperty<JSGlobalObject, JSFunction> m_iteratorProtoSymbolIteratorFunction;
    WriteBarrier<JSFunction> m_objectProtoValueOfFunction;
    WriteBarrier<JSFunction> m_functionProtoHasInstanceSymbolFunction;
    WriteBarrier<JSFunction> m_performProxyObjectHasFunction;
    WriteBarrier<JSFunction> m_performProxyObjectHasByValFunction;
    WriteBarrier<JSFunction> m_performProxyObjectGetFunction;
    WriteBarrier<JSFunction> m_performProxyObjectGetByValFunction;
    WriteBarrier<JSFunction> m_performProxyObjectSetStrictFunction;
    WriteBarrier<JSFunction> m_performProxyObjectSetSloppyFunction;
    WriteBarrier<JSFunction> m_performProxyObjectSetByValStrictFunction;
    WriteBarrier<JSFunction> m_performProxyObjectSetByValSloppyFunction;
    WriteBarrier<JSObject> m_regExpProtoSymbolReplace;
    LazyProperty<JSGlobalObject, GetterSetter> m_throwTypeErrorArgumentsCalleeGetterSetter;

    LazyProperty<JSGlobalObject, JSModuleLoader> m_moduleLoader;

    WriteBarrier<ObjectPrototype> m_objectPrototype;
    WriteBarrier<FunctionPrototype> m_functionPrototype;
    WriteBarrier<ArrayPrototype> m_arrayPrototype;
    WriteBarrier<ShadowRealmPrototype> m_shadowRealmPrototype;
    WriteBarrier<RegExpPrototype> m_regExpPrototype;
    WriteBarrier<JSIteratorPrototype> m_iteratorPrototype;
    WriteBarrier<JSIteratorHelperPrototype> m_iteratorHelperPrototype;
    WriteBarrier<AsyncIteratorPrototype> m_asyncIteratorPrototype;
    WriteBarrier<GeneratorFunctionPrototype> m_generatorFunctionPrototype;
    WriteBarrier<GeneratorPrototype> m_generatorPrototype;
    WriteBarrier<AsyncGeneratorPrototype> m_asyncGeneratorPrototype;
    WriteBarrier<ArrayIteratorPrototype> m_arrayIteratorPrototype;
    WriteBarrier<MapIteratorPrototype> m_mapIteratorPrototype;
    WriteBarrier<SetIteratorPrototype> m_setIteratorPrototype;

    LazyProperty<JSGlobalObject, Structure> m_debuggerScopeStructure;
    LazyProperty<JSGlobalObject, Structure> m_withScopeStructure;
    LazyProperty<JSGlobalObject, Structure> m_strictEvalActivationStructure;
    LazyProperty<JSGlobalObject, Structure> m_moduleEnvironmentStructure;
    LazyProperty<JSGlobalObject, Structure> m_callbackConstructorStructure;
    LazyProperty<JSGlobalObject, Structure> m_callbackFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_callbackObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_rawJSONObjectStructure;
#if JSC_OBJC_API_ENABLED
    LazyProperty<JSGlobalObject, Structure> m_objcCallbackFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_objcWrapperObjectStructure;
#endif
#ifdef JSC_GLIB_API_ENABLED
    LazyProperty<JSGlobalObject, Structure> m_glibCallbackFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_glibWrapperObjectStructure;
#endif

    WriteBarrierStructureID m_lexicalEnvironmentStructure;
    WriteBarrierStructureID m_directArgumentsStructure;
    WriteBarrierStructureID m_scopedArgumentsStructure;
    WriteBarrierStructureID m_clonedArgumentsStructure;

    WriteBarrierStructureID m_objectStructureForObjectConstructor;

    mutable WriteBarrierStructureID m_structureOfStackTraceLimit;
    mutable PropertyOffset m_offsetOfStackTraceLimit { invalidOffset };
#if USE(BUN_JSC_ADDITIONS)
    WriteBarrierStructureID m_internalFieldTupleStructure;
#endif
#if ENABLE(FFI)
    LazyProperty<JSGlobalObject, Structure> m_ffiFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_ffiCallbackStructure;
#endif

    // Lists the actual structures used for having these particular indexing shapes.
    WriteBarrierStructureID m_originalArrayStructureForIndexingShape[NumberOfArrayIndexingModes];
    // Lists the structures we should use during allocation for these particular indexing shapes.
    // These structures will differ from the originals list above when we are having a bad time.
    WriteBarrierStructureID m_arrayStructureForIndexingShapeDuringAllocation[NumberOfArrayIndexingModes];

    WriteBarrierStructureID m_nullPrototypeObjectStructure;
    WriteBarrierStructureID m_calleeStructure;

    WriteBarrierStructureID m_hostFunctionStructure;

    struct FunctionStructures {
        WriteBarrierStructureID arrowFunctionStructure;
        WriteBarrierStructureID sloppyFunctionStructure;
        WriteBarrierStructureID sloppyMethodStructure;
        WriteBarrierStructureID strictFunctionStructure;
        WriteBarrierStructureID strictMethodStructure;
    };
    FunctionStructures m_builtinFunctions;
    FunctionStructures m_ordinaryFunctions;
    WriteBarrierStructureID m_boundFunctionStructure;

    WriteBarrierStructureID m_shadowRealmObjectStructure;
    WriteBarrierStructureID m_regExpStructure;

    WriteBarrierStructureID m_asyncFunctionStructure;
    WriteBarrierStructureID m_asyncFromSyncIteratorStructure;
    WriteBarrierStructureID m_asyncGeneratorFunctionStructure;
    WriteBarrierStructureID m_generatorFunctionStructure;
    WriteBarrierStructureID m_generatorStructure;
    WriteBarrierStructureID m_asyncFunctionGeneratorStructure;
    WriteBarrierStructureID m_asyncGeneratorStructure;
    WriteBarrierStructureID m_functionWithFieldsStructure;
    WriteBarrierStructureID m_iteratorStructure;
    WriteBarrierStructureID m_iteratorHelperStructure;
    WriteBarrierStructureID m_arrayIteratorStructure;
    WriteBarrierStructureID m_mapIteratorStructure;
    WriteBarrierStructureID m_setIteratorStructure;
    WriteBarrierStructureID m_wrapForValidIteratorStructure;
    WriteBarrierStructureID m_regExpMatchesArrayStructure;
    WriteBarrierStructureID m_regExpMatchesArrayWithIndicesStructure;
    WriteBarrierStructureID m_regExpMatchesIndicesArrayStructure;
    WriteBarrierStructureID m_regExpStringIteratorStructure;
    WriteBarrierStructureID m_trustedScriptStructure;

    LazyProperty<JSGlobalObject, Structure> m_customGetterFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_customSetterFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_nativeStdFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_remoteFunctionStructure;
    WriteBarrier<AsyncFunctionPrototype> m_asyncFunctionPrototype;
    WriteBarrier<AsyncGeneratorFunctionPrototype> m_asyncGeneratorFunctionPrototype;
    LazyProperty<JSGlobalObject, Structure> m_iteratorResultObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_promiseAllSettledFulfilledResultStructure;
    LazyProperty<JSGlobalObject, Structure> m_promiseAllSettledRejectedResultStructure;
    LazyProperty<JSGlobalObject, Structure> m_dataPropertyDescriptorObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_accessorPropertyDescriptorObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_promiseCapabilityObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_moduleRecordStructure;
    LazyProperty<JSGlobalObject, Structure> m_syntheticModuleRecordStructure;
    LazyProperty<JSGlobalObject, Structure> m_moduleNamespaceObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_proxyObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_callableProxyObjectStructure;
    LazyProperty<JSGlobalObject, Structure> m_proxyRevocableResultStructure;
    LazyClassStructure m_sharedArrayBufferStructure;
    LazyClassStructure m_disposableStackStructure;
    LazyClassStructure m_asyncDisposableStackStructure;

#define DEFINE_STORAGE_FOR_SIMPLE_TYPE_PROTOTYPE(capitalName, lowerName, properName, instanceType, jsName, prototypeBase, featureFlag) \
    WriteBarrier<capitalName ## Prototype> m_ ## lowerName ## Prototype;

#define DEFINE_STORAGE_FOR_SIMPLE_TYPE_STRUCTURE(capitalName, lowerName, properName, instanceType, jsName, prototypeBase, featureFlag) \
    WriteBarrierStructureID m_ ## properName ## Structure;

#define DEFINE_STORAGE_FOR_LAZY_TYPE(capitalName, lowerName, properName, instanceType, jsName, prototypeBase, featureFlag) \
    LazyClassStructure m_ ## properName ## Structure;

    FOR_EACH_SIMPLE_BUILTIN_TYPE(DEFINE_STORAGE_FOR_SIMPLE_TYPE_STRUCTURE)
    FOR_EACH_BUILTIN_DERIVED_ITERATOR_TYPE(DEFINE_STORAGE_FOR_SIMPLE_TYPE_STRUCTURE)
    FOR_EACH_SIMPLE_BUILTIN_TYPE(DEFINE_STORAGE_FOR_SIMPLE_TYPE_PROTOTYPE)
    FOR_EACH_BUILTIN_DERIVED_ITERATOR_TYPE(DEFINE_STORAGE_FOR_SIMPLE_TYPE_PROTOTYPE)
    
#if ENABLE(WEBASSEMBLY)
    LazyProperty<JSGlobalObject, Structure> m_webAssemblyModuleRecordStructure;
    LazyProperty<JSGlobalObject, Structure> m_webAssemblyFunctionStructure;
    LazyProperty<JSGlobalObject, Structure> m_webAssemblyWrapperFunctionStructure;
    LazyProperty<JSGlobalObject, JSWebAssemblyTag> m_webAssemblyJSTag;
    FOR_EACH_WEBASSEMBLY_CONSTRUCTOR_TYPE(DEFINE_STORAGE_FOR_LAZY_TYPE)
#endif // ENABLE(WEBASSEMBLY)

    FOR_EACH_LAZY_BUILTIN_TYPE(DEFINE_STORAGE_FOR_LAZY_TYPE)

#undef DEFINE_STORAGE_FOR_SIMPLE_TYPE_PROTOTYPE
#undef DEFINE_STORAGE_FOR_SIMPLE_TYPE_STRUCTURE
#undef DEFINE_STORAGE_FOR_LAZY_TYPE

    WriteBarrier<GetterSetter> m_arraySpeciesGetterSetter;
    WriteBarrier<GetterSetter> m_typedArraySpeciesGetterSetter;
    WriteBarrier<GetterSetter> m_arrayBufferSpeciesGetterSetter;
    WriteBarrier<GetterSetter> m_sharedArrayBufferSpeciesGetterSetter;
    WriteBarrier<GetterSetter> m_promiseSpeciesGetterSetter;
    WriteBarrier<JSObject> m_unhandledRejectionCallback;

    LazyProperty<JSGlobalObject, AbstractModuleSourcePrototype> m_abstractModuleSourcePrototype;
    LazyProperty<JSGlobalObject, AbstractModuleSourceConstructor> m_abstractModuleSourceConstructor;

    LazyProperty<JSGlobalObject, JSTypedArrayViewPrototype> m_typedArrayProto;
    LazyProperty<JSGlobalObject, JSTypedArrayViewConstructor> m_typedArraySuperConstructor;
    
#define DECLARE_TYPED_ARRAY_TYPE_STRUCTURE(name) \
    LazyClassStructure m_typedArray ## name; \
    LazyProperty<JSGlobalObject, Structure> m_resizableOrGrowableSharedTypedArray ## name ## Structure;
    FOR_EACH_TYPED_ARRAY_TYPE(DECLARE_TYPED_ARRAY_TYPE_STRUCTURE)
#undef DECLARE_TYPED_ARRAY_TYPE_STRUCTURE

    FixedVector<LazyProperty<JSGlobalObject, JSCell>> m_linkTimeConstants;

    StructureCache m_structureCache;
    WeakGCMap<SymbolTable*, SymbolTable> m_symbolTableCache;
    // CodeBlock::setConstantRegisters: the clone that the body of a generator, an async function or a module got for one of
    // its SymbolTable constants, by who owns the code (the UnlinkedFunctionExecutable, or the ModuleProgramExecutable) and
    // the constant's index, so that it gets the same clone when its code is generated or decoded again while an activation
    // is suspended. The owner is not kept alive and its address can come back as another owner's: what is found is checked.
    using ResumableCodeSymbolTableKey = std::pair<JSCell*, unsigned>;
    WeakGCMap<ResumableCodeSymbolTableKey, SymbolTable> m_resumableCodeSymbolTableClones;
    using ModuleProgramExecutableKey = std::pair<UniquedStringImpl*, SymbolTable*>; // module key, module scope: JSModuleRecord::getOrMakeExecutable
    WeakGCMap<ModuleProgramExecutableKey, ModuleProgramExecutable> m_moduleProgramExecutables;

    String m_name;

#if USE(BUN_JSC_ADDITIONS)
    WriteBarrier<InternalFieldTuple> m_asyncContextData;
#endif
#if ENABLE(FFI)
    std::unique_ptr<FFI::FFIContext> m_ffiContext;
#endif

#if ENABLE(REMOTE_INSPECTOR)
    // FIXME: <http://webkit.org/b/246237> Local inspection should be controlled by `inspectable` API.
    // Null in an executable from which --trim removed the Inspector, like m_inspectorDebuggable.
    struct InspectorControllerDeleter {
        InspectorControllerDeleter() = default;
        InspectorControllerDeleter(std::default_delete<Inspector::JSGlobalObjectInspectorController>) { }
        JS_EXPORT_PRIVATE void operator()(Inspector::JSGlobalObjectInspectorController*) const;
    };
    std::unique_ptr<Inspector::JSGlobalObjectInspectorController, InspectorControllerDeleter> m_inspectorController;
    // Not const as upstream has it: Bun replaces the debuggable that init() makes with one of a class of its own (Bun__ensureDebugger()).
    RefPtr<JSGlobalObjectDebuggable> m_inspectorDebuggable;
#endif

    const Ref<WatchpointSet> m_masqueradesAsUndefinedWatchpointSet;
    const Ref<WatchpointSet> m_havingABadTimeWatchpointSet;
    const Ref<WatchpointSet> m_varInjectionWatchpointSet;
    const Ref<WatchpointSet> m_varReadOnlyWatchpointSet;
    const Ref<WatchpointSet> m_regExpRecompiledWatchpointSet;
    const Ref<WatchpointSet> m_regExpLastIndexWritableWatchpointSet;
    const Ref<WatchpointSet> m_arrayBufferDetachWatchpointSet;

    struct RareData;
    std::unique_ptr<RareData> m_rareData;

    WeakRandom m_weakRandom;
    RegExpGlobalData m_regExpGlobalData;

    // If this hasn't been invalidated, it means the array iterator protocol
    // is not observable to user code yet.
    InlineWatchpointSet m_arrayIteratorProtocolWatchpointSet { IsWatched };
    InlineWatchpointSet m_mapIteratorProtocolWatchpointSet { IsWatched };
    InlineWatchpointSet m_setIteratorProtocolWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringIteratorProtocolWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringSymbolMatchWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringSymbolSearchWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringSymbolMatchAllWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringSymbolReplaceWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringSymbolSplitWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringSymbolToPrimitiveWatchpointSet { IsWatched };
    InlineWatchpointSet m_arraySymbolToPrimitiveWatchpointSet { IsWatched };
    InlineWatchpointSet m_regExpPrimordialPropertiesWatchpointSet { IsWatched };
    InlineWatchpointSet m_regExpPrototypeTestWatchpointSet { IsWatched };
    InlineWatchpointSet m_mapSetWatchpointSet { IsWatched };
    InlineWatchpointSet m_setAddWatchpointSet { IsWatched };
    InlineWatchpointSet m_promiseThenWatchpointSet { IsWatched };
    InlineWatchpointSet m_promiseResolveWatchpointSet { IsWatched };
    InlineWatchpointSet m_promiseSpeciesWatchpointSet { ClearWatchpoint };
    InlineWatchpointSet m_setPrimordialPropertiesWatchpointSet { IsWatched };
    InlineWatchpointSet m_arraySpeciesWatchpointSet { ClearWatchpoint };
    InlineWatchpointSet m_regExpSpeciesWatchpointSet { ClearWatchpoint };
    InlineWatchpointSet m_arrayJoinWatchpointSet { IsWatched };
    InlineWatchpointSet m_arrayToStringWatchpointSet { IsWatched };
    InlineWatchpointSet m_arrayNegativeOneWatchpointSet { IsWatched };
    InlineWatchpointSet m_arrayIsConcatSpreadableWatchpointSet { IsWatched };
    InlineWatchpointSet m_arrayPrototypeChainIsSaneWatchpointSet { IsWatched };
    InlineWatchpointSet m_objectPrototypeChainIsSaneWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringPrototypeChainIsSaneWatchpointSet { IsWatched };
    InlineWatchpointSet m_promisePrototypeChainIsSaneWatchpointSet { IsWatched };
    InlineWatchpointSet m_numberToStringWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringToStringWatchpointSet { IsWatched };
    InlineWatchpointSet m_stringValueOfWatchpointSet { IsWatched };
    InlineWatchpointSet m_objectPrototypeValueOfWatchpointSet { IsWatched };
    InlineWatchpointSet m_arrayPrototypeValueOfWatchpointSet { IsWatched };
    InlineWatchpointSet m_structureCacheClearedWatchpointSet { IsWatched };
    InlineWatchpointSet m_arrayBufferSpeciesWatchpointSet { ClearWatchpoint };
    InlineWatchpointSet m_sharedArrayBufferSpeciesWatchpointSet { ClearWatchpoint };
    InlineWatchpointSet m_typedArrayConstructorSpeciesWatchpointSet { IsWatched };
    InlineWatchpointSet m_typedArrayPrototypeIteratorProtocolWatchpointSet { IsWatched };
    InlineWatchpointSet m_propertyDescriptorFastPathWatchpointSet { ClearWatchpoint };
#define DECLARE_TYPED_ARRAY_TYPE_SPECIES_WATCHPOINT_SET(name) \
    InlineWatchpointSet m_typedArray ## name ## SpeciesWatchpointSet { ClearWatchpoint }; \
    InlineWatchpointSet m_typedArray ## name ## IteratorProtocolWatchpointSet { ClearWatchpoint };
    FOR_EACH_TYPED_ARRAY_TYPE(DECLARE_TYPED_ARRAY_TYPE_SPECIES_WATCHPOINT_SET)
#undef DECLARE_TYPED_ARRAY_TYPE_SPECIES_WATCHPOINT_SET

    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_arrayConstructorSpeciesWatchpoint;
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_arrayPrototypeConstructorWatchpoint;
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_regExpConstructorSpeciesWatchpoint;
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_regExpPrototypeConstructorWatchpoint;
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_promiseConstructorSpeciesWatchpoint;
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_promisePrototypeConstructorWatchpoint;
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_arrayBufferConstructorSpeciesWatchpoints[2];
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_arrayBufferPrototypeConstructorWatchpoints[2];
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_typedArrayConstructorSpeciesWatchpoint;
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_typedArrayPrototypeSymbolIteratorWatchpoint;
#define DECLARE_TYPED_ARRAY_TYPE_WATCHPOINT(name) \
    std::unique_ptr<ObjectAdaptiveStructureWatchpoint> m_typedArray ## name ## ConstructorSpeciesAbsenceWatchpoint; \
    std::unique_ptr<ObjectAdaptiveStructureWatchpoint> m_typedArray ## name ## PrototypeSymbolIteratorAbsenceWatchpoint; \
    std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>> m_typedArray ## name ## PrototypeConstructorWatchpoint;
    FOR_EACH_TYPED_ARRAY_TYPE(DECLARE_TYPED_ARRAY_TYPE_WATCHPOINT)
#undef DECLARE_TYPED_ARRAY_TYPE_WATCHPOINT
    Vector<UniqueRef<ObjectAdaptiveStructureWatchpoint>> m_installedObjectAdaptiveStructureWatchpoints;
    Vector<UniqueRef<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>>> m_installedObjectPropertyChangeAdaptiveWatchpoints;
    Vector<UniqueRef<ChainedWatchpoint>> m_installedChainedWatchpoints;

    void installObjectAdaptiveStructureWatchpoint(const ObjectPropertyCondition&, InlineWatchpointSet&);
    void installObjectPropertyChangeAdaptiveWatchpoint(const ObjectPropertyCondition&, InlineWatchpointSet&);
    void installChainedWatchpoint(InlineWatchpointSet& from, InlineWatchpointSet& to);

    NODELETE inline std::unique_ptr<ObjectAdaptiveStructureWatchpoint>& typedArrayConstructorSpeciesAbsenceWatchpoint(TypedArrayType) LIFETIME_BOUND;
    NODELETE inline std::unique_ptr<ObjectAdaptiveStructureWatchpoint>& typedArrayPrototypeSymbolIteratorAbsenceWatchpoint(TypedArrayType) LIFETIME_BOUND;
    NODELETE inline std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>>& typedArrayPrototypeConstructorWatchpoint(TypedArrayType) LIFETIME_BOUND;

    void addWeakTicket(DeferredWorkTimer::Ticket&);
    void clearWeakTickets();
    std::unique_ptr<ThreadSafeWeakHashSet<DeferredWorkTimer::Ticket>> m_weakTickets;

public:
    JSCallee* zombieFrameCallee() const LIFETIME_BOUND { return m_zombieFrameCallee.get(); }

    InlineWatchpointSet& arrayIteratorProtocolWatchpointSet() LIFETIME_BOUND { return m_arrayIteratorProtocolWatchpointSet; }
    InlineWatchpointSet& mapIteratorProtocolWatchpointSet() LIFETIME_BOUND { return m_mapIteratorProtocolWatchpointSet; }
    InlineWatchpointSet& setIteratorProtocolWatchpointSet() LIFETIME_BOUND { return m_setIteratorProtocolWatchpointSet; }
    InlineWatchpointSet& stringIteratorProtocolWatchpointSet() LIFETIME_BOUND { return m_stringIteratorProtocolWatchpointSet; }
    InlineWatchpointSet& stringSymbolMatchWatchpointSet() LIFETIME_BOUND { return m_stringSymbolMatchWatchpointSet; }
    InlineWatchpointSet& stringSymbolSearchWatchpointSet() LIFETIME_BOUND { return m_stringSymbolSearchWatchpointSet; }
    InlineWatchpointSet& stringSymbolMatchAllWatchpointSet() LIFETIME_BOUND { return m_stringSymbolMatchAllWatchpointSet; }
    InlineWatchpointSet& stringSymbolReplaceWatchpointSet() LIFETIME_BOUND { return m_stringSymbolReplaceWatchpointSet; }
    InlineWatchpointSet& stringSymbolSplitWatchpointSet() LIFETIME_BOUND { return m_stringSymbolSplitWatchpointSet; }
    InlineWatchpointSet& stringSymbolToPrimitiveWatchpointSet() LIFETIME_BOUND { return m_stringSymbolToPrimitiveWatchpointSet; }
    InlineWatchpointSet& arraySymbolToPrimitiveWatchpointSet() LIFETIME_BOUND { return m_arraySymbolToPrimitiveWatchpointSet; }
    InlineWatchpointSet& stringToStringWatchpointSet() LIFETIME_BOUND { return m_stringToStringWatchpointSet; }
    InlineWatchpointSet& stringValueOfWatchpointSet() LIFETIME_BOUND { return m_stringValueOfWatchpointSet; }
    InlineWatchpointSet& objectPrototypeValueOfWatchpointSet() LIFETIME_BOUND { return m_objectPrototypeValueOfWatchpointSet; }
    InlineWatchpointSet& arrayPrototypeValueOfWatchpointSet() LIFETIME_BOUND { return m_arrayPrototypeValueOfWatchpointSet; }
    InlineWatchpointSet& regExpPrimordialPropertiesWatchpointSet() LIFETIME_BOUND { return m_regExpPrimordialPropertiesWatchpointSet; }
    InlineWatchpointSet& regExpPrototypeTestWatchpointSet() LIFETIME_BOUND { return m_regExpPrototypeTestWatchpointSet; }
    InlineWatchpointSet& mapSetWatchpointSet() LIFETIME_BOUND { return m_mapSetWatchpointSet; }
    InlineWatchpointSet& setAddWatchpointSet() LIFETIME_BOUND { return m_setAddWatchpointSet; }
    InlineWatchpointSet& setPrimordialPropertiesWatchpointSet() LIFETIME_BOUND { return m_setPrimordialPropertiesWatchpointSet; }
    InlineWatchpointSet& promiseThenWatchpointSet() LIFETIME_BOUND { return m_promiseThenWatchpointSet; }
    InlineWatchpointSet& promiseResolveWatchpointSet() LIFETIME_BOUND { return m_promiseResolveWatchpointSet; }
    InlineWatchpointSet& arraySpeciesWatchpointSet() LIFETIME_BOUND { return m_arraySpeciesWatchpointSet; }
    InlineWatchpointSet& regExpSpeciesWatchpointSet() LIFETIME_BOUND { return m_regExpSpeciesWatchpointSet; }
    InlineWatchpointSet& promiseSpeciesWatchpointSet() LIFETIME_BOUND { return m_promiseSpeciesWatchpointSet; }
    InlineWatchpointSet& arrayPrototypeChainIsSaneWatchpointSet() LIFETIME_BOUND { return m_arrayPrototypeChainIsSaneWatchpointSet; }
    InlineWatchpointSet& objectPrototypeChainIsSaneWatchpointSet() LIFETIME_BOUND { return m_objectPrototypeChainIsSaneWatchpointSet; }
    InlineWatchpointSet& stringPrototypeChainIsSaneWatchpointSet() LIFETIME_BOUND { return m_stringPrototypeChainIsSaneWatchpointSet; }
    InlineWatchpointSet& promisePrototypeChainIsSaneWatchpointSet() LIFETIME_BOUND { return m_promisePrototypeChainIsSaneWatchpointSet; }
    InlineWatchpointSet& arrayJoinWatchpointSet() LIFETIME_BOUND { return m_arrayJoinWatchpointSet; }
    InlineWatchpointSet& arrayToStringWatchpointSet() LIFETIME_BOUND { return m_arrayToStringWatchpointSet; }
    InlineWatchpointSet& arrayNegativeOneWatchpointSet() LIFETIME_BOUND { return m_arrayNegativeOneWatchpointSet; }
    InlineWatchpointSet& arrayIsConcatSpreadableWatchpointSet() LIFETIME_BOUND { return m_arrayIsConcatSpreadableWatchpointSet; }
    InlineWatchpointSet& numberToStringWatchpointSet() LIFETIME_BOUND
    {
        RELEASE_ASSERT(Options::useJIT());
        return m_numberToStringWatchpointSet;
    }
    InlineWatchpointSet& structureCacheClearedWatchpointSet() LIFETIME_BOUND { return m_structureCacheClearedWatchpointSet; }
    inline InlineWatchpointSet& arrayBufferSpeciesWatchpointSet(ArrayBufferSharingMode) LIFETIME_BOUND;

    inline InlineWatchpointSet& typedArraySpeciesWatchpointSet(TypedArrayType) LIFETIME_BOUND;
    inline InlineWatchpointSet& typedArrayIteratorProtocolWatchpointSet(TypedArrayType) LIFETIME_BOUND;
    InlineWatchpointSet& typedArrayConstructorSpeciesWatchpointSet() LIFETIME_BOUND { return m_typedArrayConstructorSpeciesWatchpointSet; }
    InlineWatchpointSet& typedArrayPrototypeIteratorProtocolWatchpointSet() LIFETIME_BOUND { return m_typedArrayPrototypeIteratorProtocolWatchpointSet; }
    InlineWatchpointSet& propertyDescriptorFastPathWatchpointSet() LIFETIME_BOUND { return m_propertyDescriptorFastPathWatchpointSet; }

    bool isArrayPrototypeIteratorProtocolFastAndNonObservable();
    bool isTypedArrayPrototypeIteratorProtocolFastAndNonObservable(TypedArrayType);
    bool isMapPrototypeIteratorProtocolFastAndNonObservable();
    bool isSetPrototypeIteratorProtocolFastAndNonObservable();
    bool isStringPrototypeIteratorProtocolFastAndNonObservable();
    bool isMapPrototypeSetFastAndNonObservable();
    bool isSetPrototypeAddFastAndNonObservable();
    bool isArgumentsPrototypeIteratorProtocolFastAndNonObservable();

#if ENABLE(DFG_JIT) || ENABLE(AOT)
    using ReferencedGlobalPropertyWatchpointSets = HashMap<RefPtr<UniquedStringImpl>, Ref<WatchpointSet>, IdentifierRepHash>;
    ReferencedGlobalPropertyWatchpointSets m_referencedGlobalPropertyWatchpointSets;
    ConcurrentJSLock m_referencedGlobalPropertyWatchpointSetsLock;
#endif

    bool m_evalEnabled { true };
    bool m_webAssemblyEnabled { true };
    bool m_needsSiteSpecificQuirks { false };
    bool m_canDoASCIIUCADUCETLocaleCompare { false };
    unsigned m_globalLexicalBindingEpoch { 1 };
    String m_evalDisabledErrorMessage;
    String m_webAssemblyDisabledErrorMessage;
    RuntimeFlags m_runtimeFlags;
    WeakPtr<ConsoleClient> m_consoleClient;
    Weak<FunctionExecutable> m_executableForCachedFunctionExecutableForFunctionConstructor;
    
    // Added for "bun test". NaN (the default) means no override is active.
    // Using NaN as the sentinel keeps jsDateNow() non-NaN by construction,
    // which the DFG relies on (DateNow is proven SpecDoubleReal), and allows
    // pre-epoch (negative) timestamps to be overridden.
    double overridenDateNow { PNaN };

    // Every reader of the current JS time, in every tier, must go through
    // this helper: Date.now() (dateNow / operationDateNow), new Date()
    // (constructDate), Date() (callDate), and Intl (dateNowImpl). The one
    // exception is Temporal.Now (systemUTCEpochNanoseconds in TemporalNow.cpp),
    // which needs the unoverridden clock at nanosecond resolution and so
    // checks overridenDateNow itself.
    double jsDateNow() const
    {
        double ms = overridenDateNow;
        return std::isnan(ms) ? WTF::jsCurrentTime() : ms;
    }

    TrustedTypesEnforcement m_trustedTypesEnforcement { TrustedTypesEnforcement::None };

    template<typename T>
    struct WeakCustomGetterOrSetterHash {
        static unsigned hash(T*);
        static bool equal(T*, T*);
        // Templated on U=T so T::CustomFunctionPointer is a dependent name and lookup is
        // deferred to call time; otherwise instantiating this struct (as a HashSet trait)
        // requires JSCustomGetterFunction/JSCustomSetterFunction to be complete in every
        // TU that includes this header, which fails under -fforce-emit-vtables.
        template<typename U = T>
        static unsigned hash(const PropertyName&, typename U::CustomFunctionPointer, const ClassInfo*);

        // HashTable gates WeakCustomGetterOrSetterHashTranslator::equal() on this flag too, and that
        // one dereferences the bucket it is handed.
        static constexpr bool safeToCompareToEmptyOrDeleted = false;
    };

    using WeakGCSetJSCustomGetterFunction = WeakGCSet<JSCustomGetterFunction, WeakCustomGetterOrSetterHash<JSCustomGetterFunction>>;
    using WeakGCSetJSCustomSetterFunction = WeakGCSet<JSCustomSetterFunction, WeakCustomGetterOrSetterHash<JSCustomSetterFunction>>;

    WeakGCSetJSCustomGetterFunction m_customGetterFunctionSet;
    WeakGCSetJSCustomSetterFunction m_customSetterFunctionSet;

    WeakGCSetJSCustomGetterFunction& customGetterFunctionSet() LIFETIME_BOUND { return m_customGetterFunctionSet; }
    WeakGCSetJSCustomSetterFunction& customSetterFunctionSet() LIFETIME_BOUND { return m_customSetterFunctionSet; }

    const Ref<ImportMap> m_importMap;

    const Ref<SymbolImpl> m_intlLegacyConstructedSymbol;

    HashMap<String, JSCJSGlobalObjectSignpostIdentifier> m_signposts;

#if ASSERT_ENABLED
    const JSGlobalObject* m_globalObjectAtDebuggerEntry { nullptr };
#endif

    const GlobalObjectMethodTable* m_globalObjectMethodTable;

    inline void createRareDataIfNeeded();
        
public:
    using Base = JSSegmentedVariableObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags | HasStaticPropertyTable | OverridesGetOwnPropertySlot | OverridesPut | IsImmutablePrototypeExoticObject;

    static constexpr DestructionMode needsDestruction = NeedsDestruction;
    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.globalObjectSpace<mode>();
    }

    JS_EXPORT_PRIVATE static JSGlobalObject* create(VM&, Structure*);
    JS_EXPORT_PRIVATE static JSGlobalObject* createWithCustomMethodTable(VM&, Structure*, const GlobalObjectMethodTable*);

    DECLARE_EXPORT_INFO;

#if USE(BUN_JSC_ADDITIONS)
    bool isAsyncContextTrackingEnabled() const { return vm().isAsyncContextTrackingEnabled(); }
    void setAsyncContextTrackingEnabled(bool isEnabled)
    {
        if (isEnabled)
            vm().setAsyncContextTrackingEnabled();
    }
    static constexpr ptrdiff_t offsetOfAsyncContextData() { return OBJECT_OFFSETOF(JSGlobalObject, m_asyncContextData); }
#endif

    bool hasDebugger() const { return m_debugger; }
    NODELETE bool hasInteractiveDebugger() const;
    const RuntimeFlags& runtimeFlags() const LIFETIME_BOUND { return m_runtimeFlags; }

#if ENABLE(DFG_JIT)
    NODELETE WatchpointSet* getReferencedPropertyWatchpointSet(UniquedStringImpl*);
    WatchpointSet& ensureReferencedPropertyWatchpointSet(UniquedStringImpl*);
#endif

    std::optional<unsigned> stackTraceLimit() const;

    JS_EXPORT_PRIVATE void startSignpost(String&&);
    JS_EXPORT_PRIVATE void stopSignpost(String&&);

protected:
    JS_EXPORT_PRIVATE explicit JSGlobalObject(VM&, Structure*, const GlobalObjectMethodTable* = nullptr);

    JS_EXPORT_PRIVATE void finishCreation(VM&);

    JS_EXPORT_PRIVATE void finishCreation(VM&, JSObject*);

    void addSymbolTableEntry(const Identifier&);

public:
    JS_EXPORT_PRIVATE ~JSGlobalObject();
    JS_EXPORT_PRIVATE static void destroy(JSCell*);

    DECLARE_VISIT_CHILDREN_WITH_MODIFIER(JS_EXPORT_PRIVATE);

    JS_EXPORT_PRIVATE static bool getOwnPropertySlot(JSObject*, JSGlobalObject*, PropertyName, PropertySlot&);
    JS_EXPORT_PRIVATE static bool put(JSCell*, JSGlobalObject*, PropertyName, JSValue, PutPropertySlot&);
    JS_EXPORT_PRIVATE static bool defineOwnProperty(JSObject*, JSGlobalObject*, PropertyName, const PropertyDescriptor&, bool shouldThrow);

    bool canDeclareGlobalFunction(const Identifier&);
    template<BindingCreationContext> void createGlobalFunctionBinding(const Identifier&);

    inline bool canDeclareGlobalVar(const Identifier&);
    template<BindingCreationContext> inline void createGlobalVarBinding(const Identifier&);

    inline JSScope* globalScope();
    JSGlobalLexicalEnvironment* globalLexicalEnvironment() LIFETIME_BOUND { return m_globalLexicalEnvironment.get(); }

    JSScope* globalScopeExtension() LIFETIME_BOUND { return m_globalScopeExtension.get(); }
    void setGlobalScopeExtension(JSScope*);
    NODELETE void clearGlobalScopeExtension();

    JSCallee* globalCallee() LIFETIME_BOUND { return m_globalCallee.get(); }
    JSCallee* evalCallee() LIFETIME_BOUND { return m_evalCallee.get(); }

    // The following accessors return primordial values, even if a script
    // replaces the global object's associated property.

    GetterSetter* arraySpeciesGetterSetter() const LIFETIME_BOUND { return m_arraySpeciesGetterSetter.get(); }
    GetterSetter* typedArraySpeciesGetterSetter() const LIFETIME_BOUND { return m_typedArraySpeciesGetterSetter.get(); }
    GetterSetter* promiseSpeciesGetterSetter() const LIFETIME_BOUND { return m_promiseSpeciesGetterSetter.get(); }

    ArrayConstructor* arrayConstructor() const LIFETIME_BOUND { return m_arrayConstructor.get(); }
    RegExpConstructor* regExpConstructor() const LIFETIME_BOUND { return m_regExpConstructor.get(); }
    ObjectConstructor* objectConstructor() const LIFETIME_BOUND { return m_objectConstructor.get(); }
    FunctionConstructor* functionConstructor() const LIFETIME_BOUND { return m_functionConstructor.get(); }
    JSPromiseConstructor* promiseConstructor() const LIFETIME_BOUND { return m_promiseConstructor.get(); }
    JSIteratorConstructor* iteratorConstructor() const LIFETIME_BOUND { return m_iteratorConstructor.get(); }

    IntlCollator* defaultCollator() const LIFETIME_BOUND { return m_defaultCollator.get(this); }
    IntlCollator* cachedLocaleCompareCollator(JSString* locale);
    bool canDoASCIIUCADUCETLocaleCompare() const { return m_canDoASCIIUCADUCETLocaleCompare; }
    IntlDateTimeFormat* defaultDateTimeFormat() const LIFETIME_BOUND { return m_defaultDateTimeFormat.get(this); }
    IntlDateTimeFormat* defaultDateFormat() const LIFETIME_BOUND { return m_defaultDateFormat.get(this); }
    IntlDateTimeFormat* defaultTimeFormat() const LIFETIME_BOUND { return m_defaultTimeFormat.get(this); }
    IntlNumberFormat* defaultNumberFormat() const LIFETIME_BOUND { return m_defaultNumberFormat.get(this); }
    IntlNumberFormat* cachedToLocaleStringNumberFormat(JSString* locale);

    NullGetterFunction* nullGetterFunction() const LIFETIME_BOUND { return m_nullGetterFunction.get(); }
    NullSetterFunction* nullSetterFunction() const LIFETIME_BOUND { return m_nullSetterFunction.get(); }
    NullSetterFunction* nullSetterStrictFunction() const LIFETIME_BOUND { return m_nullSetterStrictFunction.get(); }

    JSFunction* parseIntFunction() const LIFETIME_BOUND { return m_parseIntFunction.get(this); }
    JSFunction* parseFloatFunction() const LIFETIME_BOUND { return m_parseFloatFunction.get(this); }

    JSFunction* evalFunction() const;
    JSFunction* throwTypeErrorFunction() const;
    JSFunction* objectProtoToStringFunction() const LIFETIME_BOUND { return m_objectProtoToStringFunction.get(this); }
    JSFunction* objectProtoToStringFunctionConcurrently() const LIFETIME_BOUND { return m_objectProtoToStringFunction.getConcurrently(); }
    JSFunction* arrayProtoToStringFunction() const LIFETIME_BOUND { return m_arrayProtoToStringFunction.get(this); }
    JSFunction* arrayProtoValuesFunction() const LIFETIME_BOUND { return m_arrayProtoValuesFunction.get(this); }
    JSFunction* arrayProtoValuesFunctionConcurrently() const LIFETIME_BOUND { return m_arrayProtoValuesFunction.getConcurrently(); }
    JSFunction* asyncFromSyncIteratorPrototypeNextFunction() const LIFETIME_BOUND { return m_asyncFromSyncIteratorProtoNextFunction.get(this); }
    JSFunction* mapProtoEntriesFunction() const LIFETIME_BOUND { return m_mapProtoEntriesFunction.get(this); }
    JSFunction* mapProtoEntriesFunctionConcurrently() const LIFETIME_BOUND { return m_mapProtoEntriesFunction.getConcurrently(); }
    JSMapIterator* exhaustedMapIterator() const LIFETIME_BOUND { return m_exhaustedMapIterator.get(this); }
    JSMapIterator* exhaustedMapIteratorConcurrently() const LIFETIME_BOUND { return m_exhaustedMapIterator.getConcurrently(); }
    JSSetIterator* exhaustedSetIterator() const LIFETIME_BOUND { return m_exhaustedSetIterator.get(this); }
    JSSetIterator* exhaustedSetIteratorConcurrently() const LIFETIME_BOUND { return m_exhaustedSetIterator.getConcurrently(); }
    JSFunction* setProtoValuesFunction() const LIFETIME_BOUND { return m_setProtoValuesFunction.get(this); }
    JSFunction* setProtoValuesFunctionConcurrently() const LIFETIME_BOUND { return m_setProtoValuesFunction.getConcurrently(); }
    JSFunction* stringProtoSymbolIteratorFunction() const LIFETIME_BOUND { return m_stringProtoSymbolIteratorFunction.get(this); }
    JSFunction* stringProtoSymbolIteratorFunctionConcurrently() const LIFETIME_BOUND { return m_stringProtoSymbolIteratorFunction.getConcurrently(); }
    JSFunction* iteratorProtoSymbolIteratorFunction() const LIFETIME_BOUND { return m_iteratorProtoSymbolIteratorFunction.get(this); }
    JSFunction* iteratorProtoSymbolIteratorFunctionConcurrently() const LIFETIME_BOUND { return m_iteratorProtoSymbolIteratorFunction.getConcurrently(); }
    JSFunction* iteratorProtocolFunction() const;
    JSFunction* promiseProtoThenFunction() const;
#if USE(BUN_JSC_ADDITIONS)
    JSFunction* performPromiseThenFunction() const;
    JSFunction* rejectPromiseFunction() const;
#endif
    JSFunction* objectProtoValueOfFunction() const LIFETIME_BOUND { return m_objectProtoValueOfFunction.get(); }
    JSFunction* numberProtoToStringFunction() const LIFETIME_BOUND { return m_numberProtoToStringFunction.getInitializedOnMainThread(this); }
    JSFunction* functionProtoHasInstanceSymbolFunction() const LIFETIME_BOUND { return m_functionProtoHasInstanceSymbolFunction.get(); }
    JSFunction* regExpProtoExecFunction() const;
    JSFunction* stringProtoSubstringFunction() const;
    JSFunction* performProxyObjectHasFunction() const;
    JSFunction* performProxyObjectHasFunctionConcurrently() const;
    JSFunction* performProxyObjectHasByValFunction() const;
    JSFunction* performProxyObjectHasByValFunctionConcurrently() const;
    JSFunction* performProxyObjectGetFunction() const;
    JSFunction* performProxyObjectGetFunctionConcurrently() const;
    JSFunction* performProxyObjectGetByValFunction() const;
    JSFunction* performProxyObjectGetByValFunctionConcurrently() const;
    JSFunction* performProxyObjectSetSloppyFunction() const;
    JSFunction* performProxyObjectSetSloppyFunctionConcurrently() const;
    JSFunction* performProxyObjectSetStrictFunction() const;
    JSFunction* performProxyObjectSetStrictFunctionConcurrently() const;
    JSFunction* performProxyObjectSetByValSloppyFunction() const;
    JSFunction* performProxyObjectSetByValSloppyFunctionConcurrently() const;
    JSFunction* performProxyObjectSetByValStrictFunction() const;
    JSFunction* performProxyObjectSetByValStrictFunctionConcurrently() const;
    JSObject* regExpProtoSymbolReplaceFunction() const LIFETIME_BOUND { return m_regExpProtoSymbolReplace.get(); }
    GetterSetter* regExpProtoFlagsGetter() const;
    GetterSetter* regExpProtoDotAllGetter() const;
    GetterSetter* regExpProtoGlobalGetter() const;
    GetterSetter* regExpProtoHasIndicesGetter() const;
    GetterSetter* regExpProtoIgnoreCaseGetter() const;
    GetterSetter* regExpProtoMultilineGetter() const;
    GetterSetter* regExpProtoStickyGetter() const;
    GetterSetter* regExpProtoUnicodeGetter() const;
    GetterSetter* regExpProtoUnicodeSetsGetter() const;
    GetterSetter* throwTypeErrorArgumentsCalleeGetterSetter() const LIFETIME_BOUND { return m_throwTypeErrorArgumentsCalleeGetterSetter.get(this); }
    
    JSModuleLoader* moduleLoader() const LIFETIME_BOUND { return m_moduleLoader.get(this); }

    ObjectPrototype* objectPrototype() const LIFETIME_BOUND { return m_objectPrototype.get(); }
    FunctionPrototype* functionPrototype() const LIFETIME_BOUND { return m_functionPrototype.get(); }
    ArrayPrototype* arrayPrototype() const LIFETIME_BOUND { return m_arrayPrototype.get(); }
    JSObject* booleanPrototype() const LIFETIME_BOUND;
    StringPrototype* stringPrototype() const LIFETIME_BOUND { return m_stringPrototype.get(); }
    JSObject* numberPrototype() const LIFETIME_BOUND;
    BigIntPrototype* bigIntPrototype() const LIFETIME_BOUND { return m_bigIntPrototype.get(); }
    JSObject* datePrototype() const LIFETIME_BOUND;
    SymbolPrototype* symbolPrototype() const LIFETIME_BOUND { return m_symbolPrototype.get(); }
    ShadowRealmPrototype* shadowRealmPrototype() const LIFETIME_BOUND { return m_shadowRealmPrototype.get(); }
    RegExpPrototype* regExpPrototype() const LIFETIME_BOUND { return m_regExpPrototype.get(); }
    JSObject* errorPrototype() const LIFETIME_BOUND;
    JSIteratorPrototype* iteratorPrototype() const LIFETIME_BOUND { return m_iteratorPrototype.get(); }
    JSIteratorHelperPrototype* iteratorHelperPrototype() const LIFETIME_BOUND { return m_iteratorHelperPrototype.get(); }
    AsyncIteratorPrototype* asyncIteratorPrototype() const LIFETIME_BOUND { return m_asyncIteratorPrototype.get(); }
    GeneratorFunctionPrototype* generatorFunctionPrototype() const LIFETIME_BOUND { return m_generatorFunctionPrototype.get(); }
    GeneratorPrototype* generatorPrototype() const LIFETIME_BOUND { return m_generatorPrototype.get(); }
    AsyncFunctionPrototype* asyncFunctionPrototype() const LIFETIME_BOUND { return m_asyncFunctionPrototype.get(); }
    ArrayIteratorPrototype* arrayIteratorPrototype() const LIFETIME_BOUND { return m_arrayIteratorPrototype.get(); }
    MapIteratorPrototype* mapIteratorPrototype() const LIFETIME_BOUND { return m_mapIteratorPrototype.get(); }
    SetIteratorPrototype* setIteratorPrototype() const LIFETIME_BOUND { return m_setIteratorPrototype.get(); }
    JSObject* mapPrototype() const LIFETIME_BOUND;
    // Workaround for the name conflict between JSCell::setPrototype.
    JSObject* jsSetPrototype() const LIFETIME_BOUND;
    JSPromisePrototype* promisePrototype() const LIFETIME_BOUND { return m_promisePrototype.get(); }
    AsyncGeneratorPrototype* asyncGeneratorPrototype() const LIFETIME_BOUND { return m_asyncGeneratorPrototype.get(); }
    AsyncGeneratorFunctionPrototype* asyncGeneratorFunctionPrototype() const LIFETIME_BOUND { return m_asyncGeneratorFunctionPrototype.get(); }
    JSValue nullPrototype() const { return jsNull(); }
    SymbolImpl* intlLegacyConstructedSymbol() const { return m_intlLegacyConstructedSymbol.ptr(); }

    Structure* debuggerScopeStructure() const { return m_debuggerScopeStructure.get(this); }
    Structure* withScopeStructure() const { return m_withScopeStructure.get(this); }
    Structure* strictEvalActivationStructure() const { return m_strictEvalActivationStructure.get(this); }
    Structure* activationStructure() const { return m_lexicalEnvironmentStructure.get(); }
    Structure* moduleEnvironmentStructure() const { return m_moduleEnvironmentStructure.get(this); }
    Structure* directArgumentsStructure() const { return m_directArgumentsStructure.get(); }
    Structure* scopedArgumentsStructure() const { return m_scopedArgumentsStructure.get(); }
    Structure* clonedArgumentsStructure() const { return m_clonedArgumentsStructure.get(); }
    Structure* objectStructureForObjectConstructor() const { return m_objectStructureForObjectConstructor.get(); }
    StructureID objectStructureIDForObjectConstructor() const { return m_objectStructureForObjectConstructor.value(); }
    Structure* originalArrayStructureForIndexingType(IndexingType indexingType) const
    {
        ASSERT(indexingType & IsArray);
        return m_originalArrayStructureForIndexingShape[arrayIndexFromIndexingType(indexingType)].get();
    }
    Structure* arrayStructureForIndexingTypeDuringAllocation(IndexingType indexingType) const
    {
        ASSERT(indexingType & IsArray);
        return m_arrayStructureForIndexingShapeDuringAllocation[arrayIndexFromIndexingType(indexingType)].get();
    }
    Structure* arrayStructureForIndexingTypeDuringAllocation(JSGlobalObject* globalObject, IndexingType indexingType, JSValue newTarget) const;
    inline Structure* arrayStructureForProfileDuringAllocation(JSGlobalObject*, ArrayAllocationProfile*, JSValue newTarget) const;
        
    // What JSObject::makePropertiesImmutable() turns an original array structure into: the same (no) properties, the same prototype.
    inline bool isOriginalArrayStructureWithImmutableProperties(Structure*); // Defined in JSGlobalObjectInlines.h

    bool isOriginalArrayStructure(Structure* structure)
    {
        return originalArrayStructureForIndexingType(structure->indexingMode() | IsArray) == structure;
    }
        
    Structure* booleanObjectStructure() const { return m_booleanObjectStructure.get(this); }
    Structure* callbackConstructorStructure() const { return m_callbackConstructorStructure.get(this); }
    Structure* callbackFunctionStructure() const { return m_callbackFunctionStructure.get(this); }
    Structure* callbackObjectStructure() const { return m_callbackObjectStructure.get(this); }
    Structure* rawJSONObjectStructure() const { return m_rawJSONObjectStructure.get(this); }
#if JSC_OBJC_API_ENABLED
    Structure* objcCallbackFunctionStructure() const { return m_objcCallbackFunctionStructure.get(this); }
    Structure* objcWrapperObjectStructure() const { return m_objcWrapperObjectStructure.get(this); }
#endif
#ifdef JSC_GLIB_API_ENABLED
    Structure* glibCallbackFunctionStructure() const { return m_glibCallbackFunctionStructure.get(this); }
    Structure* glibWrapperObjectStructure() const { return m_glibWrapperObjectStructure.get(this); }
#endif
    Structure* dateStructure() const { return m_dateStructure.get(this); }
    Structure* nullPrototypeObjectStructure() const { return m_nullPrototypeObjectStructure.get(); }
    Structure* errorStructure() const { return m_errorStructure.get(this); }
    inline Structure* errorStructure(ErrorType) const;
    template<ErrorType errorType> Structure* errorStructureWithErrorType() const { return errorStructure(errorType); }

    Structure* calleeStructure() const { return m_calleeStructure.get(); }
    Structure* hostFunctionStructure() const { return m_hostFunctionStructure.get(); }

    Structure* arrowFunctionStructure(bool isBuiltin) const
    {
        if (isBuiltin)
            return m_builtinFunctions.arrowFunctionStructure.get();
        return m_ordinaryFunctions.arrowFunctionStructure.get();
    }
    Structure* sloppyFunctionStructure(bool isBuiltin) const
    {
        if (isBuiltin)
            return m_builtinFunctions.sloppyFunctionStructure.get();
        return m_ordinaryFunctions.sloppyFunctionStructure.get();
    }
    Structure* strictFunctionStructure(bool isBuiltin) const
    {
        if (isBuiltin)
            return m_builtinFunctions.strictFunctionStructure.get();
        return m_ordinaryFunctions.strictFunctionStructure.get();
    }
    Structure* sloppyMethodStructure(bool isBuiltin) const
    {
        if (isBuiltin)
            return m_builtinFunctions.sloppyMethodStructure.get();
        return m_ordinaryFunctions.sloppyMethodStructure.get();
    }
    Structure* strictMethodStructure(bool isBuiltin) const
    {
        if (isBuiltin)
            return m_builtinFunctions.strictMethodStructure.get();
        return m_ordinaryFunctions.strictMethodStructure.get();
    }

    Structure* boundFunctionStructure() const { return m_boundFunctionStructure.get(); }
    Structure* customGetterFunctionStructure() const { return m_customGetterFunctionStructure.get(this); }
    Structure* customSetterFunctionStructure() const { return m_customSetterFunctionStructure.get(this); }
    Structure* nativeStdFunctionStructure() const { return m_nativeStdFunctionStructure.get(this); }
    Structure* numberObjectStructure() const { return m_numberObjectStructure.get(this); }
    Structure* regExpStructure() const { return m_regExpStructure.get(); }
    Structure* shadowRealmStructure() const { return m_shadowRealmObjectStructure.get(); }
    Structure* generatorStructure() const { return m_generatorStructure.get(); }
    Structure* asyncFunctionGeneratorStructure() const { return m_asyncFunctionGeneratorStructure.get(); }
    Structure* asyncFromSyncIteratorStructure() const { return m_asyncFromSyncIteratorStructure.get(); }
    Structure* asyncGeneratorStructure() const { return m_asyncGeneratorStructure.get(); }
    Structure* functionWithFieldsStructure() const { return m_functionWithFieldsStructure.get(); }
    Structure* generatorFunctionStructure() const { return m_generatorFunctionStructure.get(); }
    Structure* asyncFunctionStructure() const { return m_asyncFunctionStructure.get(); }
    Structure* asyncGeneratorFunctionStructure() const { return m_asyncGeneratorFunctionStructure.get(); }
    Structure* iteratorStructure() const { return m_iteratorStructure.get(); }
    Structure* iteratorHelperStructure() const { return m_iteratorHelperStructure.get(); }
    Structure* arrayIteratorStructure() const { return m_arrayIteratorStructure.get(); }
    Structure* mapIteratorStructure() const { return m_mapIteratorStructure.get(); }
    Structure* setIteratorStructure() const { return m_setIteratorStructure.get(); }
    Structure* wrapForValidIteratorStructure() const { return m_wrapForValidIteratorStructure.get(); }
    Structure* stringObjectStructure() const { return m_stringObjectStructure.get(); }
    Structure* symbolObjectStructure() const { return m_symbolObjectStructure.get(); }
    Structure* iteratorResultObjectStructure() const { return m_iteratorResultObjectStructure.get(this); }
    Structure* iteratorResultObjectStructureConcurrently() const { return m_iteratorResultObjectStructure.getConcurrently(); }
    Structure* dataPropertyDescriptorObjectStructure() const { return m_dataPropertyDescriptorObjectStructure.get(this); }
    Structure* accessorPropertyDescriptorObjectStructure() const { return m_accessorPropertyDescriptorObjectStructure.get(this); }
    Structure* promiseCapabilityObjectStructure() const { return m_promiseCapabilityObjectStructure.get(this); }
    Structure* promiseAllSettledFulfilledResultStructure() const { return m_promiseAllSettledFulfilledResultStructure.get(this); }
    Structure* promiseAllSettledRejectedResultStructure() const { return m_promiseAllSettledRejectedResultStructure.get(this); }
    Structure* regExpMatchesArrayStructure() const { return m_regExpMatchesArrayStructure.get(); }
    Structure* regExpMatchesArrayWithIndicesStructure() const { return m_regExpMatchesArrayWithIndicesStructure.get(); }
    Structure* regExpMatchesIndicesArrayStructure() const { return m_regExpMatchesIndicesArrayStructure.get(); }
    Structure* regExpStringIteratorStructure() const { return m_regExpStringIteratorStructure.get(); }
    Structure* remoteFunctionStructure() const { return m_remoteFunctionStructure.get(this); }
    Structure* moduleRecordStructure() const { return m_moduleRecordStructure.get(this); }
    Structure* syntheticModuleRecordStructure() const { return m_syntheticModuleRecordStructure.get(this); }
    Structure* moduleNamespaceObjectStructure() const { return m_moduleNamespaceObjectStructure.get(this); }
    Structure* proxyObjectStructure() const { return m_proxyObjectStructure.get(this); }
    Structure* proxyObjectStructureConcurrently() const { return m_proxyObjectStructure.getConcurrently(); }
    Structure* callableProxyObjectStructure() const { return m_callableProxyObjectStructure.get(this); }
    Structure* proxyRevocableResultStructure() const { return m_proxyRevocableResultStructure.get(this); }
    Structure* disposableStackStructure() const { return m_disposableStackStructure.get(this); }
    Structure* asyncDisposableStackStructure() const { return m_asyncDisposableStackStructure.get(this); }
    Structure* restParameterStructure() const { return arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous); }
    Structure* originalRestParameterStructure() const { return originalArrayStructureForIndexingType(ArrayWithContiguous); }
    JSObject* abstractModuleSourcePrototype() const;
    JS_EXPORT_PRIVATE JSObject* abstractModuleSourceConstructor() const;
#if ENABLE(WEBASSEMBLY)
    JSObject* webAssemblyModuleBasePrototype() const;
    // The parents of the WebAssembly constructors, by the prototypeBase of FOR_EACH_WEBASSEMBLY_CONSTRUCTOR_TYPE.
    JSObject* objectConstructorBase() const;
    JSObject* errorConstructorBase() const;
    JSObject* webAssemblyModuleBaseConstructorBase() const;
    Structure* webAssemblyModuleRecordStructure() const { return m_webAssemblyModuleRecordStructure.get(this); }
    Structure* webAssemblyFunctionStructure() const { return m_webAssemblyFunctionStructure.get(this); }
    Structure* webAssemblyWrapperFunctionStructure() const { return m_webAssemblyWrapperFunctionStructure.get(this); }
    JSWebAssemblyTag* webAssemblyJSTag() LIFETIME_BOUND { return m_webAssemblyJSTag.get(this); }
#endif // ENABLE(WEBASSEMBLY)
    Structure* collatorStructure() { return m_collatorStructure.get(this); }
    Structure* dateTimeFormatStructure() { return m_dateTimeFormatStructure.get(this); }
    Structure* displayNamesStructure() { return m_displayNamesStructure.get(this); }
    Structure* durationFormatStructure() { return m_durationFormatStructure.get(this); }
    Structure* listFormatStructure() { return m_listFormatStructure.get(this); }
    Structure* numberFormatStructure() { return m_numberFormatStructure.get(this); }
    Structure* localeStructure() { return m_localeStructure.get(this); }
    Structure* pluralRulesStructure() { return m_pluralRulesStructure.get(this); }
    Structure* relativeTimeFormatStructure() { return m_relativeTimeFormatStructure.get(this); }
    Structure* segmentIteratorStructure() { return m_segmentIteratorStructure.get(this); }
    Structure* segmenterStructure() { return m_segmenterStructure.get(this); }
    Structure* segmentsStructure() { return m_segmentsStructure.get(this); }
    Structure* segmentDataObjectStructure() { return m_segmentDataObjectStructure.get(this); }
    Structure* segmentDataObjectWithIsWordLikeStructure() { return m_segmentDataObjectWithIsWordLikeStructure.get(this); }
    Structure* intlPartObjectStructure() { return m_intlPartObjectStructure.get(this); }
    Structure* intlPartObjectWithSourceStructure() { return m_intlPartObjectWithSourceStructure.get(this); }
    Structure* intlPartObjectWithUnitStructure() { return m_intlPartObjectWithUnitStructure.get(this); }
    Structure* intlPartObjectWithUnitAndSourceStructure() { return m_intlPartObjectWithUnitAndSourceStructure.get(this); }
    Structure* trustedScriptStructure() { return m_trustedScriptStructure.get(); }

    JSObject* dateTimeFormatConstructor() LIFETIME_BOUND { return m_dateTimeFormatStructure.constructor(this); }
    JSObject* dateTimeFormatPrototype() LIFETIME_BOUND;
    JSObject* numberFormatConstructor() LIFETIME_BOUND { return m_numberFormatStructure.constructor(this); }
    JSObject* numberFormatPrototype() LIFETIME_BOUND;

    Structure* durationStructure() { return m_durationStructure.get(this); }
    Structure* instantStructure() { return m_instantStructure.get(this); }
    Structure* plainDateStructure() { return m_plainDateStructure.get(this); }
    Structure* plainDateTimeStructure() { return m_plainDateTimeStructure.get(this); }
    Structure* plainMonthDayStructure() { return m_plainMonthDayStructure.get(this); }
    Structure* plainTimeStructure() { return m_plainTimeStructure.get(this); }
    Structure* plainYearMonthStructure() { return m_plainYearMonthStructure.get(this); }
    Structure* zonedDateTimeStructure() { return m_zonedDateTimeStructure.get(this); }

    JSObject* durationConstructor() { return m_durationStructure.constructor(this); }
    JSObject* instantConstructor() { return m_instantStructure.constructor(this); }
    JSObject* plainDateConstructor() { return m_plainDateStructure.constructor(this); }
    JSObject* plainDateTimeConstructor() { return m_plainDateTimeStructure.constructor(this); }
    JSObject* plainMonthDayConstructor() { return m_plainMonthDayStructure.constructor(this); }
    JSObject* plainTimeConstructor() { return m_plainTimeStructure.constructor(this); }
    JSObject* plainYearMonthConstructor() { return m_plainYearMonthStructure.constructor(this); }
    JSObject* zonedDateTimeConstructor() { return m_zonedDateTimeStructure.constructor(this); }

#if USE(BUN_JSC_ADDITIONS)
    Structure* internalFieldTupleStructure() const { return m_internalFieldTupleStructure.get(); }
#endif
#if ENABLE(FFI)
    Structure* ffiFunctionStructure() const { return m_ffiFunctionStructure.get(this); }
    Structure* ffiCallbackStructure() const { return m_ffiCallbackStructure.get(this); }
    JS_EXPORT_PRIVATE FFI::FFIContext& ffiContext();
#endif

    JS_EXPORT_PRIVATE void setInspectable(bool);
    JS_EXPORT_PRIVATE bool inspectable() const;

    NODELETE void setIsITML();

    RegExpGlobalData& regExpGlobalData() LIFETIME_BOUND { return m_regExpGlobalData; }
    static constexpr ptrdiff_t regExpGlobalDataOffset() { return OBJECT_OFFSETOF(JSGlobalObject, m_regExpGlobalData); }

    static constexpr ptrdiff_t offsetOfGlobalThis() { return OBJECT_OFFSETOF(JSGlobalObject, m_globalThis); }
    static constexpr ptrdiff_t offsetOfVM() { return OBJECT_OFFSETOF(JSGlobalObject, m_vm); }
#if ENABLE(AOT)
    // Compiled code runs some jobs without queueing them: true if the queue would run one right away.
    bool canFastQueueMicrotask() const { return m_canFastQueueMicrotask && m_microtaskRunnability == QueuedTaskResult::Executed; }
    AOT::Instance* aotInstance() const { return m_aotInstance; }
    void setAOTInstance(AOT::Instance* instance)
    {
        m_aotInstance = instance;
        m_aotTableInstance = instance;
    }
    // The instance whose tables the interpreter reads. The VM owns the tables, so a realm without its own instance has another realm's.
    AOT::Instance* aotTableInstance() const { return m_aotTableInstance; }
    void setAOTTableInstance(AOT::Instance* instance) { m_aotTableInstance = instance; }
    JSObject* contextifiedObject() const { return m_contextifiedObject; }
    void setContextifiedObject(JSObject* object) { m_contextifiedObject = object; }
    static constexpr ptrdiff_t offsetOfAOTInstance() { return OBJECT_OFFSETOF(JSGlobalObject, m_aotInstance); }
#endif
    static constexpr ptrdiff_t offsetOfGlobalLexicalEnvironment() { return OBJECT_OFFSETOF(JSGlobalObject, m_globalLexicalEnvironment); }
    static constexpr ptrdiff_t offsetOfGlobalLexicalBindingEpoch() { return OBJECT_OFFSETOF(JSGlobalObject, m_globalLexicalBindingEpoch); }
    static constexpr ptrdiff_t offsetOfCanDoASCIIUCADUCETLocaleCompare() { return OBJECT_OFFSETOF(JSGlobalObject, m_canDoASCIIUCADUCETLocaleCompare); }
    static constexpr ptrdiff_t offsetOfVarInjectionWatchpoint() { return OBJECT_OFFSETOF(JSGlobalObject, m_varInjectionWatchpointSet); }
    static constexpr ptrdiff_t offsetOfArrayIteratorProtocolWatchpointSet() { return OBJECT_OFFSETOF(JSGlobalObject, m_arrayIteratorProtocolWatchpointSet); }
    static constexpr ptrdiff_t offsetOfStringIteratorProtocolWatchpointSet() { return OBJECT_OFFSETOF(JSGlobalObject, m_stringIteratorProtocolWatchpointSet); }
    static constexpr ptrdiff_t offsetOfVarReadOnlyWatchpoint() { return OBJECT_OFFSETOF(JSGlobalObject, m_varReadOnlyWatchpointSet); }
    static constexpr ptrdiff_t offsetOfFunctionProtoHasInstanceSymbolFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_functionProtoHasInstanceSymbolFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectHasFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectHasFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectHasByValFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectHasByValFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectGetFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectGetFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectGetByValFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectGetByValFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectSetStrictFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectSetStrictFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectSetSloppyFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectSetSloppyFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectSetByValStrictFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectSetByValStrictFunction); }
    static constexpr ptrdiff_t offsetOfPerformProxyObjectSetByValSloppyFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_performProxyObjectSetByValSloppyFunction); }
    static constexpr ptrdiff_t offsetOfNullSetterStrictFunction() { return OBJECT_OFFSETOF(JSGlobalObject, m_nullSetterStrictFunction); }
    static constexpr ptrdiff_t offsetOfStringPrototype() { return OBJECT_OFFSETOF(JSGlobalObject, m_stringPrototype); }
    static constexpr ptrdiff_t offsetOfBigIntPrototype() { return OBJECT_OFFSETOF(JSGlobalObject, m_bigIntPrototype); }
    static constexpr ptrdiff_t offsetOfSymbolPrototype() { return OBJECT_OFFSETOF(JSGlobalObject, m_symbolPrototype); }

#if ENABLE(REMOTE_INSPECTOR)
    // FIXME: <http://webkit.org/b/246237> Local inspection should be controlled by `inspectable` API.
    bool hasInspectorController() const { return !!m_inspectorController; }
    NODELETE Inspector::JSGlobalObjectInspectorController& inspectorController() const;
    JSGlobalObjectDebuggable& inspectorDebuggable() LIFETIME_BOUND { return *m_inspectorDebuggable; }
    void createInspectorController();
    void disconnectInspectorController();
#endif

    void bumpGlobalLexicalBindingEpoch(VM&);
    unsigned globalLexicalBindingEpoch() const { return m_globalLexicalBindingEpoch; }
    static constexpr ptrdiff_t globalLexicalBindingEpochOffset() { return OBJECT_OFFSETOF(JSGlobalObject, m_globalLexicalBindingEpoch); }
    unsigned* addressOfGlobalLexicalBindingEpoch() LIFETIME_BOUND { return &m_globalLexicalBindingEpoch; }

    NODELETE JS_EXPORT_PRIVATE void setConsoleClient(WeakPtr<ConsoleClient>&&);
    NODELETE JS_EXPORT_PRIVATE CheckedPtr<ConsoleClient> consoleClient() const;

    void setName(const String&);
    const String& name() const LIFETIME_BOUND { return m_name; }

    StructureCache& structureCache() LIFETIME_BOUND { return m_structureCache; }
    WeakGCMap<SymbolTable*, SymbolTable>& symbolTableCache() LIFETIME_BOUND { return m_symbolTableCache; }
    WeakGCMap<ResumableCodeSymbolTableKey, SymbolTable>& resumableCodeSymbolTableClones() { return m_resumableCodeSymbolTableClones; }
    WeakGCMap<ModuleProgramExecutableKey, ModuleProgramExecutable>& moduleProgramExecutables() { return m_moduleProgramExecutables; }

    inline void setUnhandledRejectionCallback(VM&, JSObject*);
    JSObject* unhandledRejectionCallback() const LIFETIME_BOUND { return m_unhandledRejectionCallback.get(); }

    NODELETE static void reportUncaughtExceptionAtEventLoop(JSGlobalObject*, Exception*);
    static JSObject* currentScriptExecutionOwner(JSGlobalObject* global) { return global; }
    static ScriptExecutionStatus scriptExecutionStatus(JSGlobalObject*, JSObject*) { return ScriptExecutionStatus::Running; }
    static void reportViolationForUnsafeEval(JSGlobalObject*, const String&) { }
    static String codeForEval(JSGlobalObject*, JSValue) { return nullString(); }
    static bool canCompileStrings(JSGlobalObject*, CompilationType, String, const ArgList&) { return true; }
    static Structure* trustedScriptStructure(JSGlobalObject*) { return nullptr; }

    inline JSObject* arrayBufferPrototype(ArrayBufferSharingMode) const;
    inline Structure* arrayBufferStructure(ArrayBufferSharingMode) const;
    inline Structure* arrayBufferStructureConcurrently(ArrayBufferSharingMode) const;
    template<ArrayBufferSharingMode sharingMode> Structure* arrayBufferStructureWithSharingMode() const { return arrayBufferStructure(sharingMode); }
    inline JSObject* arrayBufferConstructor(ArrayBufferSharingMode) const;
    JS_EXPORT_PRIVATE void exposeSharedArrayBuffer();
    inline GetterSetter* arrayBufferSpeciesGetterSetter(ArrayBufferSharingMode) const;

#define DEFINE_ACCESSORS_FOR_SIMPLE_TYPE(capitalName, lowerName, properName, instanceType, jsName, prototypeBase, featureFlag) \
    Structure* properName ## Structure() { return m_ ## properName ## Structure.get(); }

    FOR_EACH_SIMPLE_BUILTIN_TYPE(DEFINE_ACCESSORS_FOR_SIMPLE_TYPE)
    FOR_EACH_BUILTIN_DERIVED_ITERATOR_TYPE(DEFINE_ACCESSORS_FOR_SIMPLE_TYPE)

#undef DEFINE_ACCESSORS_FOR_SIMPLE_TYPE

#define DEFINE_ACCESSORS_FOR_LAZY_TYPE(capitalName, lowerName, properName, instanceType, jsName, prototypeBase, featureFlag) \
    Structure* properName ## Structure() { return m_ ## properName ## Structure.get(this); } \
    Structure* properName ## StructureConcurrently() { return m_ ## properName ## Structure.getConcurrently(); } \
    JSObject* properName ## Constructor() { return m_ ## properName ## Structure.constructor(this); }

    FOR_EACH_LAZY_BUILTIN_TYPE(DEFINE_ACCESSORS_FOR_LAZY_TYPE)
    FOR_EACH_WEBASSEMBLY_CONSTRUCTOR_TYPE(DEFINE_ACCESSORS_FOR_LAZY_TYPE)

#undef DEFINE_ACCESSORS_FOR_LAZY_TYPE

    inline LazyClassStructure& lazyTypedArrayStructure(TypedArrayType) LIFETIME_BOUND;
    inline const LazyClassStructure& lazyTypedArrayStructure(TypedArrayType) const LIFETIME_BOUND;
    inline LazyProperty<JSGlobalObject, Structure>& lazyResizableOrGrowableSharedTypedArrayStructure(TypedArrayType) LIFETIME_BOUND;
    inline const LazyProperty<JSGlobalObject, Structure>& lazyResizableOrGrowableSharedTypedArrayStructure(TypedArrayType) const LIFETIME_BOUND;
    inline Structure* typedArrayStructure(TypedArrayType, bool isResizableOrGrowableShared) const;
    inline Structure* typedArrayStructureConcurrently(TypedArrayType, bool isResizableOrGrowableShared) const;
    inline bool isOriginalTypedArrayStructure(Structure*, bool isResizableOrGrowableShared);
    template<TypedArrayType type> Structure* typedArrayStructureWithTypedArrayType() const { return typedArrayStructure(type, /* isResizableOrGrowableShared */ false); }
    template<TypedArrayType type> Structure* resizableOrGrowableSharedTypedArrayStructureWithTypedArrayType() const { return typedArrayStructure(type, /* isResizableOrGrowableShared */ true); }

    inline JSObject* typedArrayConstructor(TypedArrayType) const;
    inline JSObject* typedArrayConstructorConcurrently(TypedArrayType) const;
    inline JSObject* typedArrayPrototype(TypedArrayType) const;

    inline JSCell* linkTimeConstant(LinkTimeConstant) const;
    template<typename Type> inline Type linkTimeConstantConcurrently(LinkTimeConstant) const;

    inline JSObject* asyncGeneratorPrototypeNextFunction() const;
    inline JSObject* asyncIteratorPrototypeSymbolAsyncIteratorFunction() const;

    WatchpointSet& masqueradesAsUndefinedWatchpointSet() LIFETIME_BOUND { return m_masqueradesAsUndefinedWatchpointSet.get(); }
    WatchpointSet& havingABadTimeWatchpointSet() LIFETIME_BOUND { return m_havingABadTimeWatchpointSet.get(); }
    WatchpointSet& varInjectionWatchpointSet() LIFETIME_BOUND { return m_varInjectionWatchpointSet.get(); }
    WatchpointSet& varReadOnlyWatchpointSet() LIFETIME_BOUND { return m_varReadOnlyWatchpointSet.get(); }
    WatchpointSet& regExpRecompiledWatchpointSet() LIFETIME_BOUND { return m_regExpRecompiledWatchpointSet.get(); }
    WatchpointSet& regExpLastIndexWritableWatchpointSet() LIFETIME_BOUND { return m_regExpLastIndexWritableWatchpointSet.get(); }
    WatchpointSet& arrayBufferDetachWatchpointSet() LIFETIME_BOUND { return m_arrayBufferDetachWatchpointSet.get(); }

    bool isHavingABadTime() const
    {
        return m_havingABadTimeWatchpointSet->hasBeenInvalidated();
    }
    bool typedArraysInterceptIndexedStores() const { return m_typedArraysInterceptIndexedStores; }
    // True of a prototype object that could begin to intercept indexed accesses, once its realm has given slow-put storage to everything with elements below such objects.
    static bool isTakenToInterceptIndexedAccesses(const JSObject*);
        
    void haveABadTime(VM&);
    void haveABadTime(VM&, JSObject* interceptor);

    void notifyArrayBufferDetaching();

    void clearStructureCache(VM&);
        
    static bool objectPrototypeIsSaneConcurrently(Structure* objectPrototypeStructure);
    bool arrayPrototypeChainIsSaneConcurrently(Structure* arrayPrototypeStructure, Structure* objectPrototypeStructure);
    bool stringPrototypeChainIsSaneConcurrently(Structure* stringPrototypeStructure, Structure* objectPrototypeStructure);
    bool objectPrototypeChainIsSane();
    bool arrayPrototypeChainIsSane();
    bool stringPrototypeChainIsSane();

    bool isRegExpRecompiled() const
    {
        return m_regExpRecompiledWatchpointSet->hasBeenInvalidated();
    }

    inline void setProfileGroup(unsigned);
    inline unsigned profileGroup() const;

    Debugger* debugger() const { return m_debugger; }
    void setDebugger(Debugger*);

    const GlobalObjectMethodTable* globalObjectMethodTable() const { return m_globalObjectMethodTable; }

    static bool supportsRichSourceInfo(const JSGlobalObject*) { return true; }

    static JSGlobalObject* deriveShadowRealmGlobalObject(JSGlobalObject*);

    static bool shouldInterruptScript(const JSGlobalObject*) { return true; }
    static bool shouldInterruptScriptBeforeTimeout(const JSGlobalObject*) { return false; }
    static RuntimeFlags javaScriptRuntimeFlags(const JSGlobalObject*) { return RuntimeFlags(); }

    JS_EXPORT_PRIVATE void queueMicrotask(InternalMicrotask, JSValue, JSValue, JSValue, JSValue);

    JS_EXPORT_PRIVATE static void queueMicrotaskToEventLoop(JSGlobalObject&, QueuedTask&&);
    JS_EXPORT_PRIVATE static void promiseRejectionTracker(JSGlobalObject*, JSPromise*, JSPromiseRejectionOperation);
    static void reportViolationForUnsafeEval(const JSGlobalObject*, const String&) { }

    bool evalEnabled() const { return m_evalEnabled; }
    bool webAssemblyEnabled() const { return m_webAssemblyEnabled; }
    TrustedTypesEnforcement trustedTypesEnforcement() const { return m_trustedTypesEnforcement; }
    const String& evalDisabledErrorMessage() const LIFETIME_BOUND { return m_evalDisabledErrorMessage; }
    const String& webAssemblyDisabledErrorMessage() const LIFETIME_BOUND { return m_webAssemblyDisabledErrorMessage; }
    void setEvalEnabled(bool enabled, const String& errorMessage = String())
    {
        m_evalEnabled = enabled;
        m_evalDisabledErrorMessage = errorMessage;
    }
    void setWebAssemblyEnabled(bool enabled, const String& errorMessage = String())
    {
        m_webAssemblyEnabled = enabled;
        m_webAssemblyDisabledErrorMessage = errorMessage;
    }
    void setTrustedTypesEnforcement(TrustedTypesEnforcement enforcement)
    {
        if (Options::useTrustedTypes())
            m_trustedTypesEnforcement = enforcement;
    }

    void queueMicrotask(VM&, QueuedTask&&);
    void queueMicrotask(VM&, InternalMicrotask, uint8_t, JSValue, JSValue, JSValue);
#if USE(BUN_JSC_ADDITIONS)
    void queueMicrotask(VM&, InternalMicrotask, uint8_t, JSValue, JSValue, JSValue, JSValue);
#endif
    void queueMicrotaskSlow(VM&, QueuedTask&&);
    void queueMicrotaskSlow(VM&, InternalMicrotask, uint8_t, JSValue, JSValue, JSValue);
#if USE(BUN_JSC_ADDITIONS)
    void queueMicrotaskSlow(VM&, InternalMicrotask, uint8_t, JSValue, JSValue, JSValue, JSValue);
#endif

#if ASSERT_ENABLED
    const JSGlobalObject* globalObjectAtDebuggerEntry() const { return m_globalObjectAtDebuggerEntry; }
    void setGlobalObjectAtDebuggerEntry(const JSGlobalObject* globalObject) { m_globalObjectAtDebuggerEntry = globalObject; }
#endif

    void resetPrototype(VM&, JSValue prototype);

    VM& vm() const { return *m_vm; }
    JSObject* globalThis() const;
    WriteBarrier<JSObject>* addressOfGlobalThis() LIFETIME_BOUND { return &m_globalThis; }
    OptionSet<CodeGenerationMode> defaultCodeGenerationMode() const;

    FunctionExecutable* tryGetCachedFunctionExecutableForFunctionConstructor(const Identifier& name, StringView program, const SourceOrigin&, SourceTaintedness, const String& sourceURL, const TextPosition& startPosition, LexicallyScopedFeatures, FunctionConstructionMode);
    void cachedFunctionExecutableForFunctionConstructor(FunctionExecutable*);

    static inline Structure* createStructure(VM&, JSValue prototype);
    static inline Structure* createStructureForShadowRealm(VM&, JSValue prototype);

    inline std::unique_ptr<OpaqueJSClassContextData>& contextData(OpaqueJSClass*);

    static constexpr ptrdiff_t weakRandomOffset() { return OBJECT_OFFSETOF(JSGlobalObject, m_weakRandom); }
    double weakRandomNumber() { return m_weakRandom.get(); }
    unsigned weakRandomInteger() { return m_weakRandom.getUint32(); }
    WeakRandom& weakRandom() { return m_weakRandom; }

    bool needsSiteSpecificQuirks() const { return m_needsSiteSpecificQuirks; }
    JS_EXPORT_PRIVATE void exposeDollarVM(VM&);

#if JSC_OBJC_API_ENABLED
    JSWrapperMap* wrapperMap() const { return m_wrapperMap.get(); }
    void setWrapperMap(JSWrapperMap* map) { m_wrapperMap = map; }
#endif
#ifdef JSC_GLIB_API_ENABLED
    WrapperMap* wrapperMap() const { return m_wrapperMap.get(); }
    void setWrapperMap(std::unique_ptr<WrapperMap>&&);
#endif

    void installSaneChainWatchpoints();
    void installNumberPrototypeWatchpoint(NumberPrototype*);
    void installMapPrototypeWatchpoint(MapPrototype*);
    void installSetPrototypeWatchpoint(SetPrototype*);
    void tryInstallArrayBufferSpeciesWatchpoint(ArrayBufferSharingMode);
    void tryInstallTypedArraySpeciesWatchpoint(TypedArrayType);
    void installTypedArrayIteratorProtocolWatchpoint(JSObject* prototype, TypedArrayType);
    void installTypedArrayConstructorSpeciesWatchpoint(JSTypedArrayViewConstructor*);
    void installTypedArrayPrototypeIteratorProtocolWatchpoint(JSTypedArrayViewPrototype*);
    void tryInstallPropertyDescriptorFastPathWatchpoint();

    const ImportMap& importMap() const LIFETIME_BOUND { return m_importMap.get(); }
    ImportMap& importMap() LIFETIME_BOUND { return m_importMap.get(); }

    QueuedTaskResult microtaskRunnability() const { return m_microtaskRunnability; }
    void setMicrotaskRunnability(QueuedTaskResult runnability)
    {
        m_microtaskRunnability = runnability;
#if ENABLE(AOT)
        if (m_vm->hasCompiledCode())
            didChangeMicrotaskQueueing();
#endif
    }

    void setAssociatedContextIsFullyActive(bool value)
    {
        m_associatedContextIsFullyActive = value;
        updateCanFastQueueMicrotask();
    }

    MicrotaskQueue& microtaskQueue() const;
    JS_EXPORT_PRIVATE void setMicrotaskQueue(Ref<MicrotaskQueue>&&);

protected:
    enum class HasSpeciesProperty : bool { No, Yes };
    template<typename SpeciesWatchpoint>
    void tryInstallSpeciesWatchpoint(JSObject* prototype, JSObject* constructor, std::unique_ptr<ObjectPropertyChangeAdaptiveWatchpoint<InlineWatchpointSet>>& constructorWatchpoint, std::unique_ptr<SpeciesWatchpoint>&, InlineWatchpointSet&, HasSpeciesProperty, GetterSetter*);

    struct GlobalPropertyInfo;
    JS_EXPORT_PRIVATE void addStaticGlobals(std::span<GlobalPropertyInfo>);

    void setNeedsSiteSpecificQuirks(bool needQuirks) { m_needsSiteSpecificQuirks = needQuirks; }

private:
    friend class LLIntOffsetsExtractor;

    NODELETE static const GlobalObjectMethodTable* baseGlobalObjectMethodTable();

    void notifyArrayBufferDetachingSlow();
    void fireWatchpointAndMakeAllArrayStructuresSlowPut(VM&);
    void setGlobalThis(VM&, JSObject* globalThis);

    template<ErrorType errorType>
    void initializeErrorConstructor(LazyClassStructure::Initializer&);

    void initializeAggregateErrorConstructor(LazyClassStructure::Initializer&);
    void initializeSuppressedErrorConstructor(LazyClassStructure::Initializer&);

    JS_EXPORT_PRIVATE void init(VM&);
    void initStaticGlobals();
    void fixupPrototypeChainWithObjectPrototype(VM&);

    JS_EXPORT_PRIVATE static void clearRareData(JSCell*);

#if JSC_OBJC_API_ENABLED
    RetainPtr<JSWrapperMap> m_wrapperMap;
#endif
#ifdef JSC_GLIB_API_ENABLED
    std::unique_ptr<WrapperMap> m_wrapperMap;
#endif
};

inline JSObject* JSScope::globalThis()
{ 
    return realm()->globalThis();
}

inline JSObject* JSGlobalObject::globalThis() const
{ 
    return m_globalThis.get();
}

ALWAYS_INLINE VM& getVM(JSGlobalObject* globalObject)
{
    return globalObject->vm();
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
