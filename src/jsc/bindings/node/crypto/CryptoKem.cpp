#include "CryptoKem.h"
#include "CryptoUtil.h"
#include "ErrorCode.h"
#include "JSBuffer.h"
#include "KeyObject.h"
#include "NodeCryptoJob.h"
#include "NodeValidator.h"
#include <JavaScriptCore/ObjectConstructor.h>

using namespace JSC;
using namespace ncrypto;

namespace Bun {

namespace {

struct KemJobCtx {
    RefPtr<KeyObjectData> key;
    // Set for a decapsulation.
    std::optional<Vector<uint8_t>> input;
    DataPointer sharedKey;
    DataPointer ciphertext;

    void runTask(JSGlobalObject*)
    {
        ClearErrorOnReturn clearErrorOnReturn;
        auto ctx = key->asymmetricKey.newCtx();
        if (!ctx)
            return;

        size_t sharedKeyLength = 0;
        if (input) {
            if (!EVP_PKEY_decapsulate_init(ctx.get(), nullptr) || !EVP_PKEY_decapsulate(ctx.get(), nullptr, &sharedKeyLength, input->begin(), input->size()))
                return;
            auto secret = DataPointer::Alloc(sharedKeyLength);
            if (!secret || !EVP_PKEY_decapsulate(ctx.get(), static_cast<uint8_t*>(secret.get()), &sharedKeyLength, input->begin(), input->size()))
                return;
            sharedKey = secret.resize(sharedKeyLength);
            return;
        }

        size_t ciphertextLength = 0;
        if (!EVP_PKEY_encapsulate_init(ctx.get(), nullptr) || !EVP_PKEY_encapsulate(ctx.get(), nullptr, &ciphertextLength, nullptr, &sharedKeyLength))
            return;
        auto secret = DataPointer::Alloc(sharedKeyLength);
        auto encapsulated = DataPointer::Alloc(ciphertextLength);
        if (!secret || !encapsulated || !EVP_PKEY_encapsulate(ctx.get(), static_cast<uint8_t*>(encapsulated.get()), &ciphertextLength, static_cast<uint8_t*>(secret.get()), &sharedKeyLength))
            return;
        sharedKey = secret.resize(sharedKeyLength);
        ciphertext = encapsulated.resize(ciphertextLength);
    }

    JSObject* createFailure(JSGlobalObject* globalObject) const
    {
        return createError(globalObject, ErrorCode::ERR_CRYPTO_OPERATION_FAILED, input ? "Decapsulation failed"_s : "Encapsulation failed"_s);
    }

    JSValue createResult(JSGlobalObject* globalObject) const
    {
        auto& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSValue sharedKeyValue = WebCore::createBuffer(globalObject, sharedKey.span());
        RETURN_IF_EXCEPTION(scope, {});
        if (input)
            return sharedKeyValue;
        JSValue ciphertextValue = WebCore::createBuffer(globalObject, ciphertext.span());
        RETURN_IF_EXCEPTION(scope, {});
        auto* result = constructEmptyObject(globalObject);
        putDirectNamed(vm, result, "sharedKey"_s, sharedKeyValue);
        putDirectNamed(vm, result, "ciphertext"_s, ciphertextValue);
        return result;
    }

    JSCallbackArgs runFromJS(JSGlobalObject* globalObject)
    {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        if (!sharedKey) {
            auto* error = createFailure(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            return { error };
        }
        JSValue result = createResult(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        return { jsNull(), result };
    }
};

}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/crypto/kem.js
static EncodedJSValue runKem(JSGlobalObject* globalObject, CryptoKeyType keyType, JSValue keyValue, JSValue ciphertextValue, JSValue callbackValue)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    ClearErrorOnReturn clearErrorOnReturn;

    if (!callbackValue.isUndefined()) {
        V::validateFunction(scope, globalObject, callbackValue, "callback"_s);
        RETURN_IF_EXCEPTION(scope, {});
    }

    bool isDecapsulation = keyType == CryptoKeyType::Private;
    auto prepared = isDecapsulation
        ? KeyObject::preparePrivateKey(globalObject, scope, keyValue)
        : KeyObject::preparePublicOrPrivateKey(globalObject, scope, keyValue);
    RETURN_IF_EXCEPTION(scope, {});

    KemJobCtx ctx;
    if (isDecapsulation) {
        auto ciphertext = getArrayBufferOrView2(globalObject, scope, ciphertextValue, "ciphertext"_s, jsUndefined());
        RETURN_IF_EXCEPTION(scope, {});
        ctx.input = copyArgumentBytes(globalObject, scope, std::span { ciphertext->data(), ciphertext->size() }, "ciphertext"_s);
        RETURN_IF_EXCEPTION(scope, {});
    }

    if (prepared.keyData)
        ctx.key = WTF::move(*prepared.keyData);
    else {
        auto key = KeyObject::getPublicOrPrivateKey(globalObject, scope, prepared.keyDataView, keyType, prepared.formatType, prepared.encodingType, prepared.cipher, WTF::move(prepared.passphrase));
        RETURN_IF_EXCEPTION(scope, {});
        ctx.key = key.data();
    }

    if (!callbackValue.isUndefined()) {
        NodeCryptoJob::schedule<KemJobCtx>(globalObject, AsyncHooksEvent::DeriveBitsRequest, callbackValue, WTF::move(ctx));
        return JSValue::encode(jsUndefined());
    }

    ctx.runTask(globalObject);
    if (!ctx.sharedKey) {
        auto* error = ctx.createFailure(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        return throwVMError(globalObject, scope, error);
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(ctx.createResult(globalObject)));
}

JSC_DEFINE_HOST_FUNCTION(jsEncapsulate, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return runKem(globalObject, CryptoKeyType::Public, callFrame->argument(0), jsUndefined(), callFrame->argument(1));
}

JSC_DEFINE_HOST_FUNCTION(jsDecapsulate, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return runKem(globalObject, CryptoKeyType::Private, callFrame->argument(0), callFrame->argument(1), callFrame->argument(2));
}

} // namespace Bun
