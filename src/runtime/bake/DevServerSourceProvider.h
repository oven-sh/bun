#pragma once
#include "root.h"
#include "headers-handwritten.h"
#include "JavaScriptCore/SourceOrigin.h"
#include "ZigGlobalObject.h"
#include "BunClientData.h"

namespace Bake {

class DevServerSourceProvider;

// Implemented on the Rust side to register the source provider. It takes over the JSON.
extern "C" void Bun__addDevServerSourceProvider(void* bun_vm, DevServerSourceProvider* opaque_source_provider, const BunString* specifier, const BunString* text, const char* sourceMapJSONPtr, size_t sourceMapJSONLength);
extern "C" void Bun__removeDevServerSourceProvider(void* bun_vm, DevServerSourceProvider* opaque_source_provider, const BunString* specifier);

class DevServerSourceProvider final : public JSC::StringSourceProvider {
public:
    static Ref<DevServerSourceProvider> create(
        JSC::JSGlobalObject* globalObject,
        const String& source,
        const char* sourceMapJSONPtr,
        size_t sourceMapJSONLength,
        const JSC::SourceOrigin& sourceOrigin,
        String&& sourceURL,
        const TextPosition& startPosition,
        JSC::SourceProviderSourceType sourceType)
    {
        auto provider = adoptRef(*new DevServerSourceProvider(source, sourceOrigin, WTF::move(sourceURL), startPosition, sourceType));
        auto specifier = Bun::toString(provider->sourceURL());
        provider->m_bunVM = WebCore::clientData(globalObject->vm().rootVM())->bunVM;
        provider->m_specifier = specifier;
        auto text = Bun::toString(source);
        Bun__addDevServerSourceProvider(provider->m_bunVM, provider.ptr(), &specifier, &text, sourceMapJSONPtr, sourceMapJSONLength);
        return provider;
    }

private:
    DevServerSourceProvider(
        const String& source,
        const JSC::SourceOrigin& sourceOrigin,
        String&& sourceURL,
        const TextPosition& startPosition,
        JSC::SourceProviderSourceType sourceType)
        : StringSourceProvider(
              source,
              sourceOrigin,
              JSC::SourceTaintedOrigin::Untainted,
              WTF::move(sourceURL),
              startPosition,
              sourceType)
    {
    }

    ~DevServerSourceProvider()
    {
        if (m_bunVM) {
            Bun__removeDevServerSourceProvider(m_bunVM, this, &m_specifier);
        }
    }

    // The Rust VirtualMachine of the root VM, since the provider can outlive the
    // thread that loads it, captured at creation. Not the GC-allocated
    // Zig::GlobalObject: this destructor runs from JSC sweep, by which point
    // the global object cell may already have been swept.
    void* m_bunVM { nullptr };
    BunString m_specifier;
};

} // namespace Bake
