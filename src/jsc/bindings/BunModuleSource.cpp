#include "root.h"

#include "BunModuleSource.h"

#include "ErrorCode.h"
#include "ModuleHooks.h"
#include "NodeCommandLine.h"
#include "PathInlines.h"
#include "headers-handwritten.h"

#include <JavaScriptCore/AbstractModuleRecord.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSWebAssembly.h>
#include <JavaScriptCore/JSWebAssemblyModule.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/WasmCapabilities.h>
#include <wtf/URL.h>

// jsc_hooks.rs. Gives the bytes of the file that `moduleKey` names to Bun__createWebAssemblyModuleFromBytes and returns its WebAssembly.Module. Empty when it has thrown.
extern "C" JSC::EncodedJSValue Bun__webAssemblyModuleSourceOfFile(JSC::JSGlobalObject*, const BunString* moduleKey);

namespace Bun {

using namespace JSC;

#if ENABLE(WEBASSEMBLY)

// The WebAssembly.Module that the module loader makes of the bytes of the file at `path`, which a CompileError names. Empty when it has thrown.
extern "C" EncodedJSValue Bun__createWebAssemblyModuleFromBytes(JSGlobalObject* globalObject, const uint8_t* bytes, size_t length, const BunString* path)
{
    return JSValue::encode(JSWebAssembly::createModuleForModuleLoader(globalObject, std::span { bytes, length }, path->toWTFString()));
}

#else

// No module has a module source, so nothing asks for one.
extern "C" EncodedJSValue Bun__createWebAssemblyModuleFromBytes(JSGlobalObject*, const uint8_t*, size_t, const BunString*) { RELEASE_ASSERT_NOT_REACHED(); }

#endif

// Whether the registry of the loader has the record, or the loader asks before it makes one. The record of a node:vm module is in no registry.
static bool isModuleOfLoader(JSModuleLoader* loader, const Identifier& key, AbstractModuleRecord* record)
{
    if (!record)
        return true;
    for (auto& [mapKey, entry] : loader->moduleMap()) {
        if (mapKey.first == key.impl() && entry && entry->record() == record)
            return true;
    }
    return false;
}

// The text of `import.meta.url` in a module that the loader made of a file (ImportMetaObject::createFromSpecifier).
static String urlOfModuleKey(const String& key)
{
    auto index = key.find('?');
    if (index == notFound)
        return URL::fileURLWithFileSystemPath(key).string();
    URL url = URL::fileURLWithFileSystemPath(StringView(key).left(index));
    url.setQuery(StringView(key).substring(index + 1));
    return url.string();
}

JSObject* moduleLoaderModuleSource(JSGlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key, AbstractModuleRecord* record)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

#if ENABLE(WEBASSEMBLY)
    // Only the module of a WebAssembly file has a module source, and only where a WebAssembly.Module can be made.
    if (record && record->hasHostModuleSource() && Wasm::isSupported() && globalObject->webAssemblyEnabled()) {
        BunString moduleKey = Bun::toString(key.string().string());
        JSValue source = JSValue::decode(Bun__webAssemblyModuleSourceOfFile(globalObject, &moduleKey));
        RETURN_IF_EXCEPTION(scope, nullptr);
        return source.getObject();
    }
    if (Bun__pretendsToBeNode && record && !record->hasLiveExports() && !key.isSymbol() && isModuleOfLoader(loader, key, record)) {
        JSObject* source = moduleSourceOfWrappedWasm(defaultGlobalObject(globalObject), key.string(), record);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (source)
            return source;
    }
#endif
    // Node.js prints the URL of a module of its loader and the identifier of a node:vm module as it is. A Symbol key reads as its description.
    bool isFileOfLoader = !key.isSymbol() && isAbsolutePath(key.string()) && isModuleOfLoader(loader, key, record);
    // WTF::URL aborts on a text that does not fit in a String, and percent-encoding makes a text up to nine times as long.
    bool fitsInURL = key.length() <= (String::MaxLength - 8) / 9;
    MessageBuilder message;
    message.append("Source phase import object is not defined for module '"_s);
    if (isFileOfLoader && fitsInURL)
        message.append(urlOfModuleKey(key.string()));
    else
        message.append(StringView(key.impl()));
    message.append('\'');
    throwError(globalObject, scope, ErrorCode::ERR_SOURCE_PHASE_NOT_DEFINED, message);
    return nullptr;
}

} // namespace Bun
