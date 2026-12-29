/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTShell.h"

#if ENABLE(AOT)

#include "AOTBuiltinTable.h"
#include "AOTBuiltinTableBindings.h"
#include "AOTClosure.h"
#include "AOTHost.h"
#include "AOTImageLoading.h"
#include "AOTObject.h"
#include "AOTObjectModel.h"
#include "AOTPhaseTimes.h"
#include "AOTRuntimeReporter.h"
#include "AOTRuntimeTable.h"
#include "AOTSavedFrame.h"
#include "AOTSlimClosure.h"
#include "AOTVector.h"
#include "AbstractModuleRecord.h"
#include "ConsoleClient.h"
#include "CustomGetterSetter.h"
#include "Exception.h"
#include "GlobalObjectMethodTable.h"
#include "HeapIterationScope.h"
#include "JSArray.h"
#include "JSCInlines.h"
#include "JSCPtrTag.h"
#include "JSFunction.h"
#include "JSNativeStdFunction.h"
#include "JSPromise.h"
#include "MarkedBlockCage.h"
#include "MarkedSpaceInlines.h"
#include "ObjectConstructor.h"
#include "Options.h"
#include "PropertyNameArray.h"
#include "ScriptArguments.h"
#include "ScriptFetchParameters.h"
#include "Symbol.h"
#include <array>
#include <atomic>
#include <cmath>
#include <optional>
#include <stdio.h>
#include <stdlib.h>
#include <tuple>
#include <utility>
#include <wtf/DataLog.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/StdLibExtras.h>
#include <wtf/StringPrintStream.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/Threading.h>
#include <wtf/WTFProcess.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>

#if OS(WINDOWS)
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::AOT::Shell {

static JSC_DECLARE_HOST_FUNCTION(functionRunCompiledEntryPoint);
static JSC_DECLARE_HOST_FUNCTION(functionReportRejectedEntryPoint);
static JSC_DECLARE_HOST_FUNCTION(functionRequire);
static JSC_DECLARE_HOST_FUNCTION(functionSetRequireCacheEntry);
static JSC_DECLARE_HOST_FUNCTION(functionOverrideRequire);
static JSC_DECLARE_HOST_FUNCTION(functionFilesInRequireCache);
static JSC_DECLARE_HOST_FUNCTION(functionDeleteRequireCacheEntry);
static JSC_DECLARE_HOST_FUNCTION(functionAOTOperationCount);
static JSC_DECLARE_HOST_FUNCTION(functionAOTRuntimeCounters);
static JSC_DECLARE_HOST_FUNCTION(functionAOTInstructionsOfThread);
static JSC_DECLARE_HOST_FUNCTION(functionAOTPlaceOfProperty);
static JSC_DECLARE_HOST_FUNCTION(functionAOTMarksOfObject);
static JSC_DECLARE_HOST_FUNCTION(functionAOTStoreIntoSlotUntested);
static JSC_DECLARE_HOST_FUNCTION(functionAOTAddExtraPropertyUnseen);
static JSC_DECLARE_HOST_FUNCTION(functionAOTFindObjectOfLayout);
static JSC_DECLARE_HOST_FUNCTION(functionAOTSpoilReturnAddress);
static JSC_DECLARE_HOST_FUNCTION(functionAOTSpoilResumeAddresses);
static JSC_DECLARE_HOST_FUNCTION(functionAOTSkipFirstInstructionOfClosure);
static JSC_DECLARE_HOST_FUNCTION(functionLockCell);
static JSC_DECLARE_HOST_FUNCTION(functionUnlockCell);
static JSC_DECLARE_HOST_FUNCTION(functionCallWhileAnotherThreadLocksCell);
static JSC_DECLARE_HOST_FUNCTION(functionRequestTerminationOnFetch);
static JSC_DECLARE_HOST_FUNCTION(functionCallAndCancelTermination);
static JSC_DECLARE_HOST_FUNCTION(functionRequestTerminationAndCall);
static JSC_DECLARE_HOST_FUNCTION(functionRequestTerminationAndConstruct);
static JSC_DECLARE_CUSTOM_GETTER(getExportsOfModuleObject);
static JSC_DECLARE_CUSTOM_SETTER(setExportsOfModuleObject);
static JSC_DECLARE_CUSTOM_GETTER(getParentOfModuleObject);
static JSC_DECLARE_CUSTOM_GETTER(getChildrenOfModuleObject);

static constexpr std::array<ASCIILiteral, 23> functionNames {
    "runCompiledEntryPoint"_s,
    "setRequireCacheEntry"_s,
    "overrideRequire"_s,
    "filesInRequireCache"_s,
    "deleteRequireCacheEntry"_s,
    "aotOperationCount"_s,
    "aotRuntimeCounters"_s,
    "aotInstructionsOfThread"_s,
    "aotPlaceOfProperty"_s,
    "aotMarksOfObject"_s,
    "aotStoreIntoSlotUntested"_s,
    "aotAddExtraPropertyUnseen"_s,
    "aotFindObjectOfLayout"_s,
    "aotSpoilReturnAddress"_s,
    "aotSpoilResumeAddresses"_s,
    "aotSkipFirstInstructionOfClosure"_s,
    "lockCell"_s,
    "unlockCell"_s,
    "callWhileAnotherThreadLocksCell"_s,
    "requestTerminationOnFetch"_s,
    "callAndCancelTermination"_s,
    "requestTerminationAndCall"_s,
    "requestTerminationAndConstruct"_s,
};

static String& pathToTerminateOnFetch()
{
    static NeverDestroyed<String> path;
    return path;
}

struct MappedImage {
    std::span<const uint8_t> bytes;
    intptr_t descriptor;
};

#if OS(WINDOWS)
static std::optional<MappedImage> mapFile(const char* path)
{
    HANDLE file = CreateFileA(path, GENERIC_READ | GENERIC_EXECUTE, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    LARGE_INTEGER size;
    if (file == INVALID_HANDLE_VALUE || !GetFileSizeEx(file, &size))
        return std::nullopt;
    HANDLE mapping = CreateFileMappingW(file, nullptr, PAGE_WRITECOPY, 0, 0, nullptr);
    void* bytes = mapping ? MapViewOfFile(mapping, FILE_MAP_COPY, 0, 0, 0) : nullptr;
    if (!bytes)
        return std::nullopt;
    return MappedImage { { static_cast<const uint8_t*>(bytes), static_cast<size_t>(size.QuadPart) }, reinterpret_cast<intptr_t>(file) };
}
#else
static std::optional<MappedImage> mapFile(const char* path)
{
    int fileDescriptor = open(path, O_RDONLY);
    struct stat status;
    void* bytes = fileDescriptor >= 0 && !fstat(fileDescriptor, &status) ? mmap(nullptr, status.st_size, PROT_READ, MAP_PRIVATE, fileDescriptor, 0) : MAP_FAILED;
    if (bytes == MAP_FAILED)
        return std::nullopt;
    return MappedImage { { static_cast<const uint8_t*>(bytes), static_cast<size_t>(status.st_size) }, fileDescriptor };
}
#endif

void enableBuiltinTableGlobals()
{
    if (!Options::aotImagePath())
        return;
    Options::alwaysUseSharedArrayBuffer() = true;
    Options::useTemporal() = true;
    Options::useExplicitResourceManagement() = true;
    Options::useSourcePhaseImports() = true;
}

void mapImageFromOptions()
{
    const char* path = byteCast<char>(Options::aotImagePath());
    if (!path)
        return;

    BuiltinBindings::bindNativeHelpersOfEngine();
    std::optional<MappedImage> image = mapFile(path);
    if (!image) {
        dataLogLn("Cannot use ", path, ": cannot read it");
        exitProcess(EXIT_FAILURE);
    }

    Wire::ImageVerdict verdict = useImage(image->bytes, ImageFile { image->descriptor, 0 }, std::array<uint8_t, 16> { });
    if (verdict != Wire::ImageVerdict::Accepted) {
        dataLogLn("Cannot use ", path, ": ", nameOf(verdict));
        exitProcess(EXIT_FAILURE);
    }

    if (!Image::current()->header().options.useWideReferences() && !MarkedBlockCage::require()) {
        dataLogLn("Cannot use ", path, ": its references are narrow, and cells were allocated outside the cell cage");
        exitProcess(EXIT_FAILURE);
    }
}

JSC_DEFINE_HOST_FUNCTION(functionReportRejectedEntryPoint, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    globalObject->globalObjectMethodTable()->reportUncaughtExceptionAtEventLoop(globalObject, Exception::create(vm, callFrame->argument(0)));
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsUndefined());
}

static std::optional<ModuleID> moduleFromArgument(JSGlobalObject* globalObject, JSValue id)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (!Image::isRegistered()) {
        throwVMError(globalObject, scope, "no image is mapped"_s);
        return std::nullopt;
    }

    size_t recordCount = Image::current()->programTables().modules().size();
    if (!id.isInt32() || id.asInt32() < 1 || static_cast<size_t>(id.asInt32()) >= recordCount) {
        String text = id.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, std::nullopt);
        throwVMRangeError(globalObject, scope, makeString("there is no module "_s, text).impl());
        return std::nullopt;
    }
    return ModuleID(static_cast<uint32_t>(id.asInt32() - 1));
}

JSC_DEFINE_HOST_FUNCTION(functionRunCompiledEntryPoint, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    std::optional<ModuleID> module = moduleFromArgument(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });

    JSPromise* promise = importModule(globalObject, *module, std::nullopt);
    RETURN_IF_EXCEPTION(scope, { });

    JSFunction* onRejected = JSFunction::create(vm, globalObject, 1, String(), functionReportRejectedEntryPoint, ImplementationVisibility::Public);
    promise->then(globalObject, jsUndefined(), onRejected);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(functionSetRequireCacheEntry, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::optional<ModuleID> module = moduleFromArgument(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    willSetRequireCacheEntry(globalObject, *module, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionOverrideRequire, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    willChangeRequireOverride(globalObject, RequireOverride::RequireFunction, callFrame->argument(0).toBoolean(globalObject));
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionAOTOperationCount, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    const RuntimeCounts* counts = vm.aotState().counts.get();
    if (!counts)
        return JSValue::encode(jsNull());
    String name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    for (unsigned index = 0; index < numberOfEntries; ++index) {
        Entry entry = static_cast<Entry>(index);
        if (name != nameOf(entry))
            continue;
        if (!countsCallsOf(entry))
            return throwVMError(globalObject, scope, makeString("the calls of "_s, name, " are not counted"_s).impl());
        return JSValue::encode(jsNumber(static_cast<double>(counts->numberOfCalls(entry))));
    }
    return throwVMError(globalObject, scope, makeString("there is no operation "_s, name).impl());
}

JSC_DEFINE_HOST_FUNCTION(functionAOTRuntimeCounters, (JSGlobalObject* globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    const RuntimeCounts* counts = vm.aotState().counts.get();
    if (!counts)
        return JSValue::encode(jsEmptyString(vm));
    StringPrintStream out;
    counts->dump(out);
    return JSValue::encode(jsString(vm, out.toString()));
}

JSC_DEFINE_HOST_FUNCTION(functionAOTInstructionsOfThread, (JSGlobalObject*, CallFrame*))
{
    std::optional<uint64_t> instructions = InstructionCounts::ofCurrentThread();
    return JSValue::encode(instructions ? jsNumber(static_cast<double>(*instructions)) : jsNull());
}

JSC_DEFINE_HOST_FUNCTION(functionAOTPlaceOfProperty, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Object* object = compiledObjectOrNull(callFrame->argument(0));
    if (!object)
        return JSValue::encode(jsNull());
    Identifier name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    const FieldData* field = object->fieldNamed(object->state(), name);
    if (field && object->isInSlot(*field))
        return JSValue::encode(jsNontrivialString(vm, "slot"_s));
    JSObject* extra = object->extraProperties();
    bool isAmongExtraProperties = extra && extra->getDirect(vm, name);
    if (field)
        return JSValue::encode(jsNontrivialString(vm, isAmongExtraProperties ? "beside its slot"_s : "absent"_s));
    return JSValue::encode(jsNontrivialString(vm, isAmongExtraProperties ? "extra property"_s : "absent, and no field"_s));
}

JSC_DEFINE_HOST_FUNCTION(functionAOTMarksOfObject, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    Object* object = compiledObjectOrNull(callFrame->argument(0));
    if (!object)
        return JSValue::encode(jsNull());
    const std::pair<bool, ASCIILiteral> marks[] = {
        { object->isNotExtensible(), "notExtensible"_s },
        { object->isSealed(), "sealed"_s },
        { object->isFrozen(), "frozen"_s },
        { object->hasExtraProperties(), "extraProperties"_s },
        { !!(object->orderWord() & orderWordHasFieldOutsideSlot), "fieldOutsideSlot"_s },
        { object->compiledStructure().hasOtherPrototype(), "otherPrototype"_s },
        { object->mayBePrototype(), "isPrototype"_s },
    };
    StringBuilder words;
    for (auto [holds, word] : marks) {
        if (holds)
            words.append(words.isEmpty() ? ""_s : " "_s, word);
    }
    return JSValue::encode(jsString(vm, words.toString().impl()));
}

// A DOOR LEFT OPEN ON PURPOSE, for red controls alone: the value goes into the slot of the field with no look at the type that the slot is held to, as no road of the run time lets it.
JSC_DEFINE_HOST_FUNCTION(functionAOTStoreIntoSlotUntested, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Object* object = compiledObjectOrNull(callFrame->argument(0));
    if (!object)
        return JSValue::encode(jsBoolean(false));
    Identifier name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    const FieldData* field = object->fieldNamed(object->state(), name);
    return JSValue::encode(jsBoolean(field && object->store(vm, *field, AcceptedValue::provenAtBuildTime(callFrame->argument(2)))));
}

JSC_DEFINE_HOST_FUNCTION(functionAOTAddExtraPropertyUnseen, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Object* object = compiledObjectOrNull(callFrame->argument(0));
    JSObject* extraProperties = object ? object->extraProperties() : nullptr;
    if (!extraProperties)
        return JSValue::encode(jsBoolean(false));
    Identifier name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    extraProperties->putDirect(vm, name, callFrame->argument(2));
    return JSValue::encode(jsBoolean(true));
}

// So a test gets hold of an object of which the compiler has proven that nothing but compiled code ever sees it, and does to it what is ruled out: a false proof made on purpose. Null: there is none.
JSC_DEFINE_HOST_FUNCTION(functionAOTFindObjectOfLayout, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    uint32_t layout = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    Object* found = nullptr;
    {
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.objectSpace().forEachLiveCell(iterationScope, [&](HeapCell* cell, HeapCell::Kind kind) {
            Object* object = isJSCellKind(kind) ? compiledObjectOrNull(static_cast<JSCell*>(cell)) : nullptr;
            if (!object || object->layout().index != layout)
                return IterationStatus::Continue;
            found = object;
            return IterationStatus::Done;
        });
    }
    return JSValue::encode(found ? JSValue(found) : jsNull());
}

// Leaves the bare address, which only code that authenticates it stops at. False: the word lacks the signature that belongs there, and stays as it is.
static bool spoilSignature([[maybe_unused]] void*& savedAddress, [[maybe_unused]] const void* modifier)
{
#if ENABLE(RETURN_ADDRESS_SIGNING)
    void* address = removeReturnAddressSignature(savedAddress);
    if (savedAddress != JSC::signReturnAddress(address, modifier))
        return false;
    // All bits of a signature may be zero. This is one of them however many bits of an address the kernel uses.
    constexpr uintptr_t bitOfSignature = 1ULL << 54;
    savedAddress = savedAddress != address ? address : std::bit_cast<void*>(std::bit_cast<uintptr_t>(address) ^ bitOfSignature);
    return true;
#else
    return false;
#endif
}

// In the frame record so many above the one of the caller. False: there are not so many below the last entry into the VM.
JSC_DEFINE_HOST_FUNCTION(functionAOTSpoilReturnAddress, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto* end = std::bit_cast<CallerFrameAndPC*>(globalObject->vm().topEntryFrame);
    auto* record = std::bit_cast<CallerFrameAndPC*>(callFrame->callerFrameOrEntryFrame());
    for (int32_t depth = callFrame->argument(0).asInt32(); depth && record != end; --depth)
        record = std::bit_cast<CallerFrameAndPC*>(record->callerFrame);
    if (record == end)
        return JSValue::encode(jsBoolean(false));
    return JSValue::encode(spoilSignature(record->returnPC, record + 1) ? jsBoolean(true) : jsUndefined());
}

// Of every frame that waits to be resumed. The answer says where each one runs.
JSC_DEFINE_HOST_FUNCTION(functionAOTSpoilResumeAddresses, (JSGlobalObject* globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    StringBuilder places;
    {
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.objectSpace().forEachLiveCell(iterationScope, [&](HeapCell* cell, HeapCell::Kind kind) {
            auto* saved = isJSCellKind(kind) ? dynamicDowncast<SavedFrame>(static_cast<JSCell*>(cell)) : nullptr;
            if (!saved || (!saved->liesOnHeap() && saved->isOnStack()))
                return IterationStatus::Continue;
            if (spoilSignature(*std::bit_cast<void**>(std::bit_cast<uint8_t*>(saved) + SavedFrame::offsetOfResumeAddressForTesting()), saved->modifierOfResumeAddress()))
                places.append(places.isEmpty() ? ""_s : " "_s, saved->liesOnHeap() ? "heap"_s : "stack"_s);
            return IterationStatus::Continue;
        });
    }
    return JSValue::encode(jsString(vm, places.toString().impl()));
}

// For ARM64, where the unit of the offset is an instruction.
JSC_DEFINE_HOST_FUNCTION(functionAOTSkipFirstInstructionOfClosure, (JSGlobalObject*, CallFrame* callFrame))
{
    JSCell* cell = callFrame->argument(0).asCell();
    RELEASE_ASSERT(is<Closure>(cell) || is<SlimClosure>(cell));
    ++*std::bit_cast<uint64_t*>(std::bit_cast<uint8_t*>(cell) + (is<Closure>(cell) ? Closure::offsetOfEntry() : SlimClosure::offsetOfWord()));
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionFilesInRequireCache, (JSGlobalObject* globalObject, CallFrame*))
{
    StringBuilder files;
    forEachRequireCacheKey(globalObject, [&](const String& path) {
        if (findModule(path))
            files.append(files.isEmpty() ? ""_s : ","_s, path);
    });
    return JSValue::encode(jsString(globalObject->vm(), files.toString().impl()));
}

JSC_DEFINE_HOST_FUNCTION(functionDeleteRequireCacheEntry, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String key = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    std::optional<ModuleID> module = findModule(key);
    if (!module)
        return throwVMError(globalObject, scope, makeString("there is no module "_s, key).impl());
    didDeleteRequireCacheEntry(globalObject, *module);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionLockCell, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (!callFrame->argument(0).isCell())
        return throwVMError(globalObject, scope, "Expected a cell"_s);
    callFrame->argument(0).asCell()->cellLock().lock();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionUnlockCell, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (!callFrame->argument(0).isCell() || !callFrame->argument(0).asCell()->cellLock().isLocked())
        return throwVMError(globalObject, scope, "Expected a locked cell"_s);
    callFrame->argument(0).asCell()->cellLock().unlock();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCallWhileAnotherThreadLocksCell, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (!callFrame->argument(0).isCell())
        return throwVMError(globalObject, scope, "Expected a cell"_s);
    JSCell* cell = callFrame->argument(0).asCell();
    std::atomic<bool> isDone { false };
    Ref<Thread> thread = Thread::create("Cell locker"_s, [&] {
        constexpr unsigned turnsPerState = 64;
        while (!isDone.load(std::memory_order_relaxed)) {
            {
                Locker locker { cell->cellLock() };
                for (unsigned turn = 0; turn < turnsPerState && !isDone.load(std::memory_order_relaxed); ++turn) { }
            }
            for (unsigned turn = 0; turn < turnsPerState && !isDone.load(std::memory_order_relaxed); ++turn) { }
        }
    });
    JSValue result = call(globalObject, callFrame->argument(1), jsUndefined(), ArgList { }, "Expected a function"_s);
    isDone.store(true);
    thread->waitForCompletion();
    ensureStillAliveHere(cell);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionRequestTerminationOnFetch, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String path = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    pathToTerminateOnFetch() = WTF::move(path);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCallAndCancelTermination, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    vm.ensureTerminationException();
    call(globalObject, callFrame->argument(0), jsUndefined(), ArgList { }, "Expected a function"_s);
    std::ignore = scope.exception();
    bool wasPending = vm.cancelTermination();
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsBoolean(wasPending));
}

template<bool isConstruct>
static EncodedJSValue requestTerminationAndEnter(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue callee = callFrame->argument(0);
    if (isConstruct ? !callee.isConstructor() : !callee.isCallable())
        return throwVMTypeError(globalObject, scope, "Expected a function"_s);
    MarkedArgumentBuffer arguments;
    for (unsigned index = 1; index < callFrame->argumentCount(); ++index)
        arguments.append(callFrame->uncheckedArgument(index));
    RELEASE_ASSERT(!arguments.hasOverflowed());
    vm.notifyNeedTermination();
    if constexpr (isConstruct)
        RELEASE_AND_RETURN(scope, JSValue::encode(construct(globalObject, callee, arguments, "Expected a function"_s)));
    else
        RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, callee, jsUndefined(), arguments, "Expected a function"_s)));
}

JSC_DEFINE_HOST_FUNCTION(functionRequestTerminationAndCall, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return requestTerminationAndEnter<false>(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(functionRequestTerminationAndConstruct, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return requestTerminationAndEnter<true>(globalObject, callFrame);
}

class ConsoleOfShell final : public ConsoleClient {
    WTF_MAKE_TZONE_ALLOCATED(ConsoleOfShell);
    WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR(ConsoleOfShell);
public:
    void messageWithTypeAndLevel(MessageType, MessageLevel level, JSGlobalObject* globalObject, Ref<Inspector::ScriptArguments>&& arguments) final
    {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        StringBuilder line;
        for (size_t index = 0; index < arguments->argumentCount(); ++index) {
            JSValue value = arguments->argumentAt(index);
            if (index)
                line.append(' ');
            if (value.isSymbol()) {
                if (auto description = asSymbol(value)->tryGetDescriptiveString())
                    line.append(description.value());
                continue;
            }
            if (value.isDouble() && !value.asDouble() && std::signbit(value.asDouble())) {
                line.append("-0"_s);
                continue;
            }
            String text = value.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, void());
            line.append(text);
        }
        line.append('\n');
        CString bytes = makeUTF8CString(line.toString());
        FILE* stream = level == MessageLevel::Error || level == MessageLevel::Warning ? stderr : stdout;
        fwrite(bytes.data(), 1, bytes.length(), stream);
        fflush(stream);
    }

    void count(JSGlobalObject*, const String&) final { }
    void countReset(JSGlobalObject*, const String&) final { }
    void profile(JSGlobalObject*, const String&) final { }
    void profileEnd(JSGlobalObject*, const String&) final { }
    void takeHeapSnapshot(JSGlobalObject*, const String&) final { }
    void time(JSGlobalObject*, const String&) final { }
    void timeLog(JSGlobalObject*, const String&, Ref<Inspector::ScriptArguments>&&) final { }
    void timeEnd(JSGlobalObject*, const String&) final { }
    void timeStamp(JSGlobalObject*, Ref<Inspector::ScriptArguments>&&) final { }
    void record(JSGlobalObject*, Ref<Inspector::ScriptArguments>&&) final { }
    void recordEnd(JSGlobalObject*, Ref<Inspector::ScriptArguments>&&) final { }
    void screenshot(JSGlobalObject*, Ref<Inspector::ScriptArguments>&&) final { }
};

WTF_MAKE_TZONE_ALLOCATED_IMPL(ConsoleOfShell);

void addShellFunctions(VM& vm, JSGlobalObject* globalObject)
{
    if (Options::aotImagePath())
        globalObject->setConsoleClient(*new ConsoleOfShell);

    const std::pair<NativeFunction, unsigned> functions[] = {
        { functionRunCompiledEntryPoint, 1 },
        { functionSetRequireCacheEntry, 2 },
        { functionOverrideRequire, 1 },
        { functionFilesInRequireCache, 0 },
        { functionDeleteRequireCacheEntry, 1 },
        { functionAOTOperationCount, 1 },
        { functionAOTRuntimeCounters, 0 },
        { functionAOTInstructionsOfThread, 0 },
        { functionAOTPlaceOfProperty, 2 },
        { functionAOTMarksOfObject, 1 },
        { functionAOTStoreIntoSlotUntested, 3 },
        { functionAOTAddExtraPropertyUnseen, 3 },
        { functionAOTFindObjectOfLayout, 1 },
        { functionAOTSpoilReturnAddress, 1 },
        { functionAOTSpoilResumeAddresses, 0 },
        { functionAOTSkipFirstInstructionOfClosure, 1 },
        { functionLockCell, 1 },
        { functionUnlockCell, 1 },
        { functionCallWhileAnotherThreadLocksCell, 2 },
        { functionRequestTerminationOnFetch, 1 },
        { functionCallAndCancelTermination, 1 },
        { functionRequestTerminationAndCall, 1 },
        { functionRequestTerminationAndConstruct, 1 },
    };
    static_assert(std::size(functions) == functionNames.size());

    for (size_t index = 0; index < functionNames.size(); ++index) {
        auto [function, length] = functions[index];
        Identifier identifier = Identifier::fromString(vm, functionNames[index]);
        globalObject->putDirect(vm, identifier, JSFunction::create(vm, globalObject, length, identifier.string(), function, ImplementationVisibility::Public), static_cast<unsigned>(PropertyAttribute::DontEnum));
    }
}

std::span<const ASCIILiteral> shellFunctionNames()
{
    return functionNames;
}

bool isCompiledModuleKey(const String& key)
{
    return !!findModule(key);
}

JSPromise* fetchCompiledModule(JSGlobalObject* globalObject, const String& key)
{
    if (String& path = pathToTerminateOnFetch(); !path.isNull() && key.endsWith(path)) [[unlikely]] {
        path = String();
        globalObject->vm().notifyNeedTermination();
    }
    std::optional<ModuleID> module = findModule(key);
    if (!module)
        return nullptr;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    AbstractModuleRecord* record = moduleRecord(globalObject, *module);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSPromise* source = JSPromise::create(vm, globalObject->promiseStructure());
    source->fulfill(vm, record);
    return source;
}

static ModuleID moduleOfModuleObject(JSGlobalObject* globalObject, JSObject* module)
{
    return ModuleID(static_cast<uint32_t>(module->getDirect(globalObject->vm(), Identifier::fromString(globalObject->vm(), "numberInImage"_s)).asInt32()));
}

JSC_DEFINE_CUSTOM_GETTER(getExportsOfModuleObject, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    return JSValue::encode(moduleExports(globalObject, moduleOfModuleObject(globalObject, asObject(JSValue::decode(thisValue)))));
}

JSC_DEFINE_CUSTOM_SETTER(setExportsOfModuleObject, (JSGlobalObject* globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName))
{
    setModuleExports(globalObject, moduleOfModuleObject(globalObject, asObject(JSValue::decode(thisValue))), JSValue::decode(value));
    return true;
}

JSC_DEFINE_CUSTOM_GETTER(getParentOfModuleObject, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    JSObject* parent = parentModuleObject(globalObject, moduleOfModuleObject(globalObject, asObject(JSValue::decode(thisValue))));
    return JSValue::encode(parent ? JSValue(parent) : jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(getChildrenOfModuleObject, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* module = asObject(JSValue::decode(thisValue));
    auto* children = uncheckedDowncast<JSArray>(module->getDirect(vm, Identifier::fromString(vm, "listedChildren"_s)));
    bool areShown = forEachNewChild(globalObject, moduleOfModuleObject(globalObject, module), [&](JSObject* child) {
        children->push(globalObject, child);
    });
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(areShown ? JSValue(children) : jsUndefined());
}

static void addMissingHostFunctions(JSGlobalObject* globalObject, JSObject* object, BuiltinID holder)
{
    VM& vm = globalObject->vm();
    const BuiltinTable& table = BuiltinTable::singleton();
    for (BuiltinID member : table.membersOf(holder)) {
        Identifier name = table.identifierOf(vm, table.at(member).name);
        if (table.at(member).kind != BuiltinKind::Function || isValidOffset(object->getDirectOffset(vm, name)))
            continue;
        JSFunction* function = JSNativeStdFunction::create(vm, globalObject, 0, name.string(), [member](JSGlobalObject*, CallFrame*) -> EncodedJSValue {
            dataLogLn("AOT: the program needs the host's ", BuiltinTable::singleton().textOf(member), ", and this realm has no host");
            exitProcess(4);
        });
        addMissingHostFunctions(globalObject, function, table.canonicalID(member));
        object->putDirect(vm, name, function);
    }
}

void addMissingImportMetaFunctions(JSGlobalObject* globalObject, JSObject* importMeta)
{
    if (Image::current())
        addMissingHostFunctions(globalObject, importMeta, Builtins::ImportMeta);
}

static JSFunction* createRequireFunction(JSGlobalObject* globalObject)
{
    JSFunction* require = JSFunction::create(globalObject->vm(), globalObject, 1, "require"_s, functionRequire, ImplementationVisibility::Public);
    addMissingHostFunctions(globalObject, require, Builtins::ModuleRequire);
    return require;
}

static void createModuleObject(JSGlobalObject* globalObject, JSString* path, ModuleID number, OptionSet<ModuleObjectTrait> traits, ModuleObjects& objects)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSArray* children = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, void());
    JSArray* paths = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, void());

    unsigned hidden = PropertyAttribute::DontEnum | 0;
    JSObject* module = constructEmptyObject(globalObject);
    module->putDirect(vm, Identifier::fromString(vm, "numberInImage"_s), jsNumber(number.index()), hidden);
    module->putDirect(vm, Identifier::fromString(vm, "listedChildren"_s), children, hidden);
    if (traits.contains(ModuleObjectTrait::HasExportsVariable))
        module->putDirectCustomAccessor(vm, Identifiers::exportsAtom(), CustomGetterSetter::create(vm, getExportsOfModuleObject, setExportsOfModuleObject), PropertyAttribute::CustomValue | 0);
    module->putDirect(vm, Identifiers::idAtom(), traits.contains(ModuleObjectTrait::IsMain) ? jsString(vm, String("."_s).releaseImpl()) : path);
    module->putDirect(vm, Identifier::fromString(vm, "filename"_s), path);
    module->putDirect(vm, Identifier::fromString(vm, "loaded"_s), jsBoolean(true));
    module->putDirectCustomAccessor(vm, Identifier::fromString(vm, "children"_s), CustomGetterSetter::create(vm, getChildrenOfModuleObject, nullptr), PropertyAttribute::CustomValue | PropertyAttribute::ReadOnly);
    module->putDirect(vm, Identifier::fromString(vm, "paths"_s), paths);
    module->putDirectCustomAccessor(vm, Identifier::fromString(vm, "parent"_s), CustomGetterSetter::create(vm, getParentOfModuleObject, nullptr), PropertyAttribute::CustomValue | PropertyAttribute::ReadOnly);
    addMissingHostFunctions(globalObject, module, Builtins::ModuleObject);

    objects.module = module;
    objects.require = createRequireFunction(globalObject);
}

static void createRequirer(JSGlobalObject* globalObject, JSObject* importMeta, ModuleID, ModuleObjects& objects)
{
    objects.module = importMeta;
    objects.require = createRequireFunction(globalObject);
}

static JSValue requireSpecifier(JSGlobalObject* globalObject, JSObject*, JSValue specifier)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String text = specifier.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (specifier.isString()) {
        if (std::optional<ModuleID> module = findModule(text))
            RELEASE_AND_RETURN(scope, requireModule(globalObject, *module));
    }
    throwException(globalObject, scope, createError(globalObject, makeString("Cannot find module '"_s, text, '\'').impl()));
    return { };
}

JSC_DEFINE_HOST_FUNCTION(functionRequire, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    willLoadByName(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    RELEASE_AND_RETURN(scope, JSValue::encode(requireSpecifier(globalObject, nullptr, callFrame->argument(0))));
}

static JSValue resolveSpecifier(JSGlobalObject* globalObject, JSObject*, JSValue specifier, ResolvedSpecifierForm form)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String text = specifier.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    switch (form) {
    case ResolvedSpecifierForm::Path:
    case ResolvedSpecifierForm::PathForRequire:
        return jsString(vm, text.impl());
    case ResolvedSpecifierForm::URL:
        return jsString(vm, makeString("file://"_s, text).releaseImpl());
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static bool hasESModuleMarker(JSGlobalObject* globalObject, JSObject* exports)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    const Identifier& markerName = Identifiers::__esModuleAtom();

    PropertySlot slot(exports, PropertySlot::InternalMethodType::VMInquiry, &vm);
    bool isFound = exports->getPropertySlot(globalObject, markerName, slot);
    RETURN_IF_EXCEPTION(scope, false);
    return isFound && slot.isValue() && slot.getValue(globalObject, markerName).pureToBoolean() == TriState::True;
}

static void captureCommonJSExports(JSGlobalObject* globalObject, SyntheticExportRule rule, JSValue value, WTF::Vector<Identifier, 4>& names, MarkedArgumentBuffer& values)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    const Identifier& defaultName = Identifiers::defaultAtom();

    JSObject* exports = value.getObject();
    if (!exports) {
        names.append(defaultName);
        values.append(value);
        return;
    }

    bool hasMarker = rule == SyntheticExportRule::CommonJs && hasESModuleMarker(globalObject, exports);
    RETURN_IF_EXCEPTION(scope, void());

    PropertyNameArrayBuilder properties(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    exports->methodTable()->getOwnPropertyNames(exports, globalObject, properties, hasMarker ? DontEnumPropertiesMode::Exclude : DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, void());

    const Identifier& omittedName = hasMarker ? Identifiers::__esModuleAtom() : defaultName;
    bool hasDefault = false;
    for (auto& property : properties) {
        if (property == Identifiers::constructorAtom() || property == omittedName)
            continue;

        PropertySlot slot(exports, PropertySlot::InternalMethodType::Get);
        bool isFound = exports->getPropertySlot(globalObject, property, slot);
        RETURN_IF_EXCEPTION(scope, void());
        if (!isFound)
            continue;
        if ((slot.attributes() & PropertyAttribute::DontEnum) && !slot.isValue() && !slot.isCustom())
            continue;

        JSValue member = slot.getValue(globalObject, property);
        if (scope.exception()) [[unlikely]] {
            TRY_CLEAR_EXCEPTION(scope, void());
            member = jsUndefined();
        }

        names.append(property);
        values.append(member);
        hasDefault |= property == defaultName;
    }

    if (!hasDefault) {
        names.append(defaultName);
        values.append(value);
    }
}

static JSObject* captureSyntheticExports(JSGlobalObject* globalObject, SyntheticExportRule rule, JSValue value, WTF::Vector<Identifier, 4>& names, MarkedArgumentBuffer& values)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    switch (rule) {
    case SyntheticExportRule::CommonJs:
    case SyntheticExportRule::CommonJsIgnoringAnnotation:
        scope.release();
        captureCommonJSExports(globalObject, rule, value, names, values);
        return nullptr;
    case SyntheticExportRule::RuntimeModule:
        throwTypeError(globalObject, scope, "the shell has no runtime modules"_s);
        return nullptr;
    case SyntheticExportRule::None:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static JSObject* createAsyncModuleRequiredError(JSGlobalObject* globalObject, const String& path)
{
    return createTypeError(globalObject, makeString("require() async module \""_s, path, "\" is unsupported. use \"await import()\" instead."_s).impl());
}

static std::optional<ModuleID> findModuleWithAttributes(JSGlobalObject* globalObject, const String& path, const ScriptFetchParameters& attributes)
{
    String pathOfForm = makeString(path, '?', attributes.hostDefinedImportType());
    for (ModuleID form : importAttributeVariants(globalObject, path)) {
        if (modulePath(form) == pathOfForm)
            return form;
    }
    return std::nullopt;
}

constinit const ModuleHost moduleHost {
    .createModuleObject = createModuleObject,
    .createRequirer = createRequirer,
    .requireSpecifier = requireSpecifier,
    .resolveSpecifier = resolveSpecifier,
    .captureSyntheticExports = captureSyntheticExports,
    .requireNativeModule = nullptr,
    .captureNativeModuleExports = nullptr,
    .requireCache = nullptr,
    .requireExtensions = nullptr,
    .createAsyncModuleRequiredError = createAsyncModuleRequiredError,
    .createLoadError = nullptr,
    .findErrorOfLoadByName = nullptr,
    .findModuleWithAttributes = findModuleWithAttributes,
};

} // namespace JSC::AOT::Shell

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
