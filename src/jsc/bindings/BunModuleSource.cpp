#include "root.h"

#include "BunModuleSource.h"

#include "ErrorCode.h"
#include "headers-handwritten.h"

#include <JavaScriptCore/AbstractModuleRecord.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSWebAssemblyCompileError.h>
#include <JavaScriptCore/JSWebAssemblyModule.h>
#include <JavaScriptCore/WasmCapabilities.h>
#include <JavaScriptCore/WasmModule.h>
#include <JavaScriptCore/WebAssemblyCompileOptions.h>
#include <wtf/text/MakeString.h>

// jsc_hooks.rs. Gives the bytes of the file that `moduleKey` names to Bun__createWebAssemblyModuleFromBytes and returns its WebAssembly.Module. Empty when it has thrown.
extern "C" JSC::EncodedJSValue Bun__webAssemblyModuleSourceOfFile(JSC::JSGlobalObject*, const BunString* moduleKey);

namespace Bun {

using namespace JSC;

#if ENABLE(WEBASSEMBLY)

// What `new WebAssembly.Module(bytes)` makes, with the compile options that JSWebAssembly::instantiate gives a module of the module loader. Empty when it has thrown.
extern "C" EncodedJSValue Bun__createWebAssemblyModuleFromBytes(JSGlobalObject* globalObject, const uint8_t* bytes, size_t length)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    std::span<const uint8_t> source { bytes, length };
    // The debugger reads the bytes of a module later, so for it the module keeps a copy of them.
    Vector<uint8_t> copy;
    if (Options::enableWasmDebugger() && !copy.tryAppend(source)) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    auto result = Options::enableWasmDebugger() ? Wasm::Module::validateSync(vm, WTF::move(copy)) : Wasm::Module::validateSync(vm, source);
    if (!result.has_value()) [[unlikely]] {
        throwException(globalObject, scope, createJSWebAssemblyCompileError(globalObject, vm, result.error()));
        return {};
    }

    if (Options::useWasmJSStringBuiltins()) {
        auto options = WebAssemblyCompileOptions::esmIntegrationDefaults();
        auto errorMessage = options.validateBuiltinsAndImportedStrings(result.value());
        if (errorMessage.has_value()) [[unlikely]] {
            throwException(globalObject, scope, createJSWebAssemblyCompileError(globalObject, vm, errorMessage.value()));
            return {};
        }
        result.value()->applyCompileOptions(options);
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(JSWebAssemblyModule::create(vm, globalObject->webAssemblyModuleStructure(), WTF::move(result.value()))));
}

#else

// No module has a module source, so nothing asks for one.
extern "C" EncodedJSValue Bun__createWebAssemblyModuleFromBytes(JSGlobalObject*, const uint8_t*, size_t) { RELEASE_ASSERT_NOT_REACHED(); }

#endif

JSObject* moduleLoaderModuleSource(JSGlobalObject* globalObject, JSModuleLoader*, AbstractModuleRecord* record)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    const Identifier& key = record->moduleKey();
#if ENABLE(WEBASSEMBLY)
    // Only the module of a WebAssembly file has a module source, and only where a WebAssembly.Module can be made.
    if (record->hasHostModuleSource() && Wasm::isSupported() && globalObject->webAssemblyEnabled()) {
        BunString moduleKey = Bun::toString(key.string().string());
        JSValue source = JSValue::decode(Bun__webAssemblyModuleSourceOfFile(globalObject, &moduleKey));
        RETURN_IF_EXCEPTION(scope, nullptr);
        return source.getObject();
    }
#endif
    // A Symbol key reads as its description.
    auto message = makeString("Source phase import object is not defined for module '"_s, StringView(key.impl()), "'"_s);
    scope.throwException(globalObject, createError(globalObject, ErrorCode::ERR_SOURCE_PHASE_NOT_DEFINED, message));
    return nullptr;
}

} // namespace Bun
