#pragma once
#include "root.h"
#include "headers-handwritten.h"
#include "BakeGlobalObject.h"
#include "BunClientData.h"
#include "JavaScriptCore/SourceOrigin.h"

namespace Bake {

class SourceProvider;

extern "C" void Bun__addBakeSourceProviderSourceMap(void* bun_vm, SourceProvider* opaque_source_provider, const BunString* specifier, const BunString* text);
extern "C" void Bun__removeBakeSourceProviderSourceMap(void* bun_vm, SourceProvider* opaque_source_provider, const BunString* specifier);

class SourceProvider final : public JSC::StringSourceProvider {
public:
    static Ref<SourceProvider> create(
        JSC::JSGlobalObject* globalObject,
        const String& source,
        const JSC::SourceOrigin& sourceOrigin,
        String&& sourceURL,
        const TextPosition& startPosition,
        JSC::SourceProviderSourceType sourceType)
    {
        // The provider can outlive the thread that loads it.
        void* rootBunVM = WebCore::clientData(globalObject->vm().rootVM())->bunVM;
        auto provider = adoptRef(*new SourceProvider(rootBunVM, source, sourceOrigin, WTF::move(sourceURL), startPosition, sourceType));
        auto specifier = Bun::toString(provider->sourceURL());
        auto text = Bun::toString(source);
        Bun__addBakeSourceProviderSourceMap(rootBunVM, provider.ptr(), &specifier, &text);
        return provider;
    }

private:
    SourceProvider(
        void* bunVM,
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
        , m_bunVM(bunVM)
    {
    }

    // Runs during JSC's sweep, when the global object may already be swept, so use the saved `m_bunVM`.
    ~SourceProvider()
    {
        auto specifier = Bun::toString(sourceURL());
        Bun__removeBakeSourceProviderSourceMap(m_bunVM, this, &specifier);
    }

    void* m_bunVM;
};

} // namespace Bake
