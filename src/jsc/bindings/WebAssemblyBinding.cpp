#include "root.h"

#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSWebAssemblyMemory.h>
#include <JavaScriptCore/JSWebAssemblyModule.h>
#include <JavaScriptCore/WasmModule.h>

namespace Bun {

using namespace JSC;

extern "C" void JSC__SharedArrayBufferContents__deref(SharedArrayBufferContents* contents) { contents->deref(); }
extern "C" size_t JSC__SharedArrayBufferContents__byteLength(const SharedArrayBufferContents& contents) { return contents.sizeInBytes(std::memory_order_relaxed); }

#if ENABLE(WEBASSEMBLY)

extern "C" Wasm::Module* JSC__JSWebAssemblyModule__module(JSWebAssemblyModule* module) { return &Ref { module->module() }.leakRef(); }
extern "C" void JSC__Wasm__Module__deref(Wasm::Module* module) { module->deref(); }

extern "C" EncodedJSValue JSC__JSWebAssemblyModule__create(JSGlobalObject* globalObject, Wasm::Module& module)
{
    return JSValue::encode(JSWebAssemblyModule::create(globalObject->vm(), globalObject->webAssemblyModuleStructure(), Ref { module }));
}

extern "C" bool JSC__JSWebAssemblyMemory__isInstance(EncodedJSValue value) { return !!dynamicDowncast<JSWebAssemblyMemory>(JSValue::decode(value)); }

extern "C" bool JSC__JSWebAssemblyMemory__isShared(JSWebAssemblyMemory* memory)
{
    return Options::alwaysUseSharedArrayBuffer() && memory->memory().sharingMode() == MemorySharingMode::Shared;
}

// Null for a memory with a maximum of zero.
extern "C" SharedArrayBufferContents* JSC__JSWebAssemblyMemory__shared(JSWebAssemblyMemory* memory) { return RefPtr { memory->memory().shared() }.leakRef(); }

extern "C" EncodedJSValue JSC__JSWebAssemblyMemory__tryCreateShared(JSGlobalObject* globalObject, SharedArrayBufferContents* contents)
{
    if (contents && !contents->memoryHandle())
        return {};
    VM& vm = globalObject->vm();
    auto* result = JSWebAssemblyMemory::create(vm, globalObject->webAssemblyMemoryStructure());
    auto handler = [&vm, result](Wasm::Memory::GrowSuccess, PageCount oldPageCount, PageCount newPageCount) { result->growSuccessCallback(vm, oldPageCount, newPageCount); };
    // As upstream, a 64-bit memory is not told apart.
    constexpr auto addressType = Wasm::AddressType::I32;
    result->adopt(contents ? Wasm::Memory::create(*contents, addressType, WTF::move(handler)) : Wasm::Memory::createZeroSized(MemorySharingMode::Shared, addressType, WTF::move(handler)));
    vm.heap.reportExtraMemoryAllocated(result, result->memory().size());
    return JSValue::encode(result);
}

#else

extern "C" bool JSC__JSWebAssemblyMemory__isInstance(EncodedJSValue) { return false; }

// There is no module or memory to call these with.
extern "C" void* JSC__JSWebAssemblyModule__module(JSCell*) { RELEASE_ASSERT_NOT_REACHED(); }
extern "C" void JSC__Wasm__Module__deref(void*) { RELEASE_ASSERT_NOT_REACHED(); }
extern "C" EncodedJSValue JSC__JSWebAssemblyModule__create(JSGlobalObject*, void*) { RELEASE_ASSERT_NOT_REACHED(); }
extern "C" bool JSC__JSWebAssemblyMemory__isShared(JSCell*) { RELEASE_ASSERT_NOT_REACHED(); }
extern "C" SharedArrayBufferContents* JSC__JSWebAssemblyMemory__shared(JSCell*) { RELEASE_ASSERT_NOT_REACHED(); }
extern "C" EncodedJSValue JSC__JSWebAssemblyMemory__tryCreateShared(JSGlobalObject*, SharedArrayBufferContents*) { RELEASE_ASSERT_NOT_REACHED(); }

#endif

}
