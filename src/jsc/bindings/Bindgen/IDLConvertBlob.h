#pragma once
#include "Bindgen/BindgenIDLTypes.h"
#include "BunIDLConvertBase.h"
#include "blob.h"
#include "GeneratedBlob.h"
#include <JavaScriptCore/ThreadsEnabled.h>

namespace Bun::Bindgen {
struct IDLBlobRef : IDLRef<WebCore::BlobImpl, WebCore::BlobImplRefDerefTraits> {};
}

template<> struct WebCore::Converter<Bun::Bindgen::IDLBlobRef> : Bun::DefaultTryConverter<Bun::Bindgen::IDLBlobRef> {
    static constexpr bool conversionHasSideEffects = false;

    template<Bun::IDLConversionContext Ctx>
    static std::optional<typename Bun::Bindgen::IDLBlobRef::ImplementationType> tryConvert(
        JSC::JSGlobalObject& globalObject,
        JSC::JSValue value,
        Ctx& ctx)
    {
        auto* jsBlob = dynamicDowncast<Bun::Bindgen::Generated::JSBlob>(value);
        if (!jsBlob)
            return std::nullopt;
        // The ref is used without the lock, and a write on another thread replaces the store of a file.
        if (JSC::threadsEnabled()) [[unlikely]]
            return adoptRef<BlobImpl, WTF::RawPtrTraits<BlobImpl>, BlobImplRefDerefTraits>(static_cast<BlobImpl*>(Blob__snapshot(JSC::JSValue::encode(value))));
        return static_cast<BlobImpl*>(jsBlob->wrapped());
    }

    template<Bun::IDLConversionContext Ctx>
    static void throwConversionFailed(
        JSC::JSGlobalObject& globalObject,
        JSC::ThrowScope& scope,
        Ctx& ctx)
    {
        ctx.throwNotBlob(globalObject, scope);
    }
};
