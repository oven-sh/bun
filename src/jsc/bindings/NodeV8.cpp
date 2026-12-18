// Native support for the parts of `node:v8` that need to observe the
// JavaScriptCore heap directly.
#include "root.h"
#include "headers.h"

#include "BunClientData.h"
#include "BunHeapSampler.h"
#include "BunProcess.h"
#include "ErrorCode.h"
#include "NodeV8.h"
#include "PathInlines.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/BunV8HeapSnapshotBuilder.h>
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/HeapProfiler.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSScope.h>
#include <JavaScriptCore/MarkedSpaceInlines.h>
#include <JavaScriptCore/JSCJSValue.h>
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/PreventCollectionScope.h>
#include <wtf/StdLibExtras.h>

extern "C" void Bun__zeroStackBelow();

namespace Bun {

using namespace JSC;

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

// Diagnostics: the time goes into the collector.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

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

JSC_DEFINE_HOST_FUNCTION(functionQueryObjects, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue prototype = callFrame->argument(0);

    MarkedArgumentBuffer objects;
    if (prototype.isObject()) {
        Bun__zeroStackBelow();
        JSC__VM__runGC(&vm, true);
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.objectSpace().forEachLiveCell(iterationScope, [&](HeapCell* cell, HeapCell::Kind kind) {
            if (!isJSCellKind(kind))
                return IterationStatus::Continue;
            auto* object = dynamicDowncast<JSObject>(static_cast<JSCell*>(cell));
            // Scopes and the like are objects that no script may see.
            if (!object || object->inherits<JSScope>())
                return IterationStatus::Continue;
            for (JSValue link = object->getPrototypeDirect(); link && link.isObject(); link = asObject(link)->getPrototypeDirect()) {
                if (link == prototype) {
                    objects.append(object);
                    break;
                }
            }
            return IterationStatus::Continue;
        });
    }
    if (objects.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), objects)));
}

JSC_DEFINE_HOST_FUNCTION(functionHeapSnapshotFilename, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsString(JSC::getVM(globalObject), diagnosticFilename(defaultGlobalObject(globalObject), "Heap"_s, ".heapsnapshot"_s)));
}

extern "C" BunString Bun__generateHeapSnapshotV8(JSC::VM*, bool exposesNumericValues);
extern "C" int Bun__Node__writeFile(const uint8_t* path, size_t pathLength, const uint8_t* bytes, size_t length);

static bool writeDiagnosticFile(Zig::GlobalObject* globalObject, const String& directory, ASCIILiteral extension, ASCIILiteral description, const String& text)
{
    if (text.isNull())
        return false;
    auto path = makeUTF8CString(makeString(directory, PLATFORM_SEP, diagnosticFilename(globalObject, "Heap"_s, extension)));
    auto contents = tryMakeUTF8CString(text);
    if (!contents || Bun__Node__writeFile(byteCast<uint8_t>(path.span()).data(), path.length(), byteCast<uint8_t>(contents->span()).data(), contents->length()))
        return false;
    fprintf(stderr, "Wrote %s to %s\n", description.characters(), byteCast<char>(path.data()));
    return true;
}

static EncodedJSValue writeNearHeapLimit(JSGlobalObject* globalObject, CallFrame* callFrame, HeapLimitState::Diagnostic& diagnostic, decltype(diagnostic.write) write)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    // Compiled code has trap checks at which nothing may collect.
    if (diagnostic.write || vm.hasCompiledCode())
        return JSValue::encode(jsUndefined());
    uint32_t limit = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    diagnostic.directory = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    diagnostic.filesLeft = limit;
    diagnostic.write = write;
    ensureHeapHasSizeLimit(vm);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetHeapSnapshotNearHeapLimit, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return writeNearHeapLimit(globalObject, callFrame, WebCore::clientData(JSC::getVM(globalObject))->heapLimit.heapSnapshot, [](Zig::GlobalObject* globalObject, const String& directory) {
        return writeDiagnosticFile(globalObject, directory, ".heapsnapshot"_s, "snapshot"_s, OwnedString::adopt(Bun__generateHeapSnapshotV8(&globalObject->vm(), false)).transferToWTFString());
    });
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetHeapProfileNearHeapLimit, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return writeNearHeapLimit(globalObject, callFrame, WebCore::clientData(JSC::getVM(globalObject))->heapLimit.heapProfile, [](Zig::GlobalObject* globalObject, const String& directory) {
        return writeDiagnosticFile(globalObject, directory, ".heapprofile"_s, "heap profile"_s, samplingHeapProfile(globalObject->vm()));
    });
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionGenerateHeapSnapshotWithNumericValues, (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto& heapProfiler = vm.ensureHeapProfiler();
    heapProfiler.clearSnapshots();
    JSC::BunV8HeapSnapshotBuilder builder(heapProfiler);
    builder.setExposesNumericValues(true);
    String json = builder.json();
    heapProfiler.clearSnapshots();
    RETURN_IF_EXCEPTION(scope, {});
    if (json.isNull()) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    return JSValue::encode(jsString(vm, json));
}

#pragma clang attribute pop

JSC_DEFINE_HOST_FUNCTION(jsFunctionGetHeapSizes, (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    size_t limit = heapSizeLimit(vm);
    auto* clientData = WebCore::clientData(vm);
    // The young limit only starts a concurrent collection, and the engine does not pace script by it.
    // The wait grows with the heap, so only a small one is waited for.
    size_t youngLimit = clientData->heapLimit.maxYoungGenerationSize;
    size_t young = vm.heap.bytesAllocatedSinceLastCollection();
    bool isSmall = vm.heap.bytesCountedTowardSizeLimit() + young < 32 * MB;
    if (youngLimit && isSmall && young > youngLimit * JSC::Options::concurrentGCMaxHeadroom() && !vm.heap.isDeferred()) {
        PreventCollectionScope waitForCollection(vm.heap);
    }
    // The same as process.memoryUsage().heapUsed: heap.size() walks every block.
    size_t used = clientData->heapSizeAfterLastCollection();
    if (!used)
        used = vm.heap.blockBytesAllocated();
    size_t old = limit ? vm.heap.bytesCountedTowardSizeLimit() : used;
    size_t peakRSS = 0;
    getPeakRSS(&peakRSS);
    JSObject* sizes = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    auto put = [&](ASCIILiteral name, size_t value) {
        sizes->putDirect(vm, Identifier::fromString(vm, name), jsNumber(value));
    };
    put("limit"_s, limit);
    put("old"_s, old);
    put("oldCapacity"_s, limit ? old : std::max(old, vm.heap.capacity()));
    put("young"_s, limit ? vm.heap.bytesAllocatedSinceLastCollection() : 0);
    put("capacity"_s, vm.heap.capacity());
    put("external"_s, vm.heap.extraMemorySize());
    put("contexts"_s, clientData->globalObjectCount());
    put("peakRSS"_s, peakRSS);
    return JSValue::encode(sizes);
}

__attribute__((minsize)) JSC::JSValue createNodeV8Binding(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    JSC::JSObject* object = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "isStringOneByteRepresentation"_s), 1, functionIsStringOneByteRepresentation, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "startGCProfiler"_s), 0, functionStartGCProfiler, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "stopGCProfiler"_s), 1, functionStopGCProfiler, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "discardGCProfiler"_s), 1, functionDiscardGCProfiler, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "queryObjects"_s), 1, functionQueryObjects, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    object->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "heapSnapshotFilename"_s), 0, functionHeapSnapshotFilename, ImplementationVisibility::Public, JSC::NoIntrinsic, 0);
    return object;
}

} // namespace Bun
