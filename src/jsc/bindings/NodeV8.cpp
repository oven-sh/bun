// Native support for the parts of `node:v8` that need to observe the
// JavaScriptCore heap directly.
#include "root.h"

#include "BunClientData.h"
#include "BunProcess.h"
#include "ErrorCode.h"
#include "NodeV8.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSCJSValue.h>
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/StdLibExtras.h>

#include "bun_malloc.h"

namespace Bun {

using namespace JSC;

HeapSizes heapSizes(JSC::VM& vm)
{
    // heap.size() walks every block. This is what process.memoryUsage().heapUsed reports, as in Node.
    const size_t used = heapUsage(vm).used;
    // capacity() is live and can be below a size that dates from the last collection. Used is never more than size.
    return { used, std::max(vm.heap.capacity(), used), vm.heap.extraMemorySize() };
}

extern "C" HeapSizes JSC__VM__heapSizes(JSC::VM* vm) { return heapSizes(*vm); }

// The live global objects of this VM, node:vm contexts and ShadowRealms too. O(globals).
static size_t countGlobalObjects(JSC::VM& vm)
{
    size_t count = 0;
    for (JSC::IsoSubspace* space : WebCore::clientData(vm)->heapData().globalObjectSpaces()) {
        // HeapIterationScope stops every allocator in the heap, which costs more than a read. Only this subspace's have to stop.
        space->forEachDirectory([](JSC::BlockDirectory& directory) { directory.stopAllocating(); });
        space->forEachLiveCell([&](JSC::HeapCell*, JSC::HeapCell::Kind) { ++count; });
        space->forEachDirectory([](JSC::BlockDirectory& directory) { directory.resumeAllocating(); });
    }
    return count;
}

// Returns: [used, capacity, extraMemory]
JSC_DEFINE_HOST_FUNCTION(functionHeapSizes, (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSArray* result = nullptr;
    {
        ObjectInitializationScope initializationScope(vm);
        result = JSArray::tryCreateUninitializedRestricted(initializationScope, nullptr, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 3);
        if (result) {
            // Read the heap after the allocation above, which can run a collection: the three numbers describe one state.
            const HeapSizes sizes = heapSizes(vm);
            result->initializeIndex(initializationScope, 0, jsNumber(sizes.used));
            result->initializeIndex(initializationScope, 1, jsNumber(sizes.capacity));
            result->initializeIndex(initializationScope, 2, jsNumber(sizes.extraMemory));
        }
    }

    if (!result) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(result));
}

JSC_DEFINE_HOST_FUNCTION(functionCountGlobalObjects, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsNumber(countGlobalObjects(JSC::getVM(globalObject))));
}

JSC_DEFINE_HOST_FUNCTION(functionPeakRSS, (JSGlobalObject*, CallFrame*))
{
    // Same value and same fallback as bun:jsc memoryUsage().peak.
    size_t peakRSS = 0;
    if (getPeakRSS(&peakRSS) != 0)
        mi_process_info(nullptr, nullptr, nullptr, nullptr, &peakRSS, nullptr, nullptr, nullptr);
    return JSValue::encode(jsNumber(peakRSS));
}

// v8.isStringOneByteRepresentation() asks whether the engine is storing the
// string with one byte per character. JSC's JSString::is8Bit() answers exactly
// that question, so this is a faithful mapping rather than a content scan.
JSC_DEFINE_HOST_FUNCTION(functionIsStringOneByteRepresentation, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue argument = callFrame->argument(0);
    if (!argument.isString())
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "content"_s, "string"_s, argument);

    return JSValue::encode(jsBoolean(asString(argument)->is8Bit()));
}

static GCProfilerObserver& ensureGCProfilerObserver(JSGlobalObject* globalObject)
{
    auto* global = defaultGlobalObject(globalObject);
    auto& slot = global->m_gcProfilerObserver;
    if (!slot)
        slot = makeUnique<GCProfilerObserver>(global->vm());
    return *slot;
}

JSC_DEFINE_HOST_FUNCTION(functionStartGCProfiler, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsNumber(ensureGCProfilerObserver(globalObject).startSession()));
}

// FinalizationRegistry cleanup path: release the session without materializing
// the JS report, so an abandoned profiler that observed many collections is
// O(1) in JS-heap terms to clean up.
JSC_DEFINE_HOST_FUNCTION(functionDiscardGCProfiler, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    uint32_t id = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    ensureGCProfilerObserver(globalObject).stopSession(id);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionStopGCProfiler, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    uint32_t id = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto records = ensureGCProfilerObserver(globalObject).stopSession(id);
    if (!records)
        return JSValue::encode(jsUndefined());

    JSArray* result = constructEmptyArray(globalObject, nullptr, records->size());
    RETURN_IF_EXCEPTION(scope, {});

    unsigned index = 0;
    for (const auto& record : *records) {
        JSObject* entry = constructEmptyObject(globalObject);
        Bun::putDirectNamed(vm, entry, "isFullCollection"_s, jsBoolean(record.isFullCollection));
        Bun::putDirectNamed(vm, entry, "cost"_s, jsNumber(record.costMicroseconds));
        Bun::putDirectNamed(vm, entry, "usedBefore"_s, jsNumber(record.usedBefore));
        Bun::putDirectNamed(vm, entry, "capacityBefore"_s, jsNumber(record.capacityBefore));
        Bun::putDirectNamed(vm, entry, "externalBefore"_s, jsNumber(record.externalBefore));
        Bun::putDirectNamed(vm, entry, "usedAfter"_s, jsNumber(record.usedAfter));
        Bun::putDirectNamed(vm, entry, "capacityAfter"_s, jsNumber(record.capacityAfter));
        Bun::putDirectNamed(vm, entry, "externalAfter"_s, jsNumber(record.externalAfter));
        result->putDirectIndex(globalObject, index++, entry);
        RETURN_IF_EXCEPTION(scope, {});
    }

    return JSValue::encode(result);
}

JSC::JSValue createNodeV8Binding(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    JSC::JSObject* object = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "isStringOneByteRepresentation"_s), 1, functionIsStringOneByteRepresentation, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "startGCProfiler"_s), 0, functionStartGCProfiler, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "stopGCProfiler"_s), 1, functionStopGCProfiler, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "discardGCProfiler"_s), 1, functionDiscardGCProfiler, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "heapSizes"_s), 0, functionHeapSizes, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "countGlobalObjects"_s), 0, functionCountGlobalObjects, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "peakRSS"_s), 0, functionPeakRSS, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    return object;
}

} // namespace Bun
