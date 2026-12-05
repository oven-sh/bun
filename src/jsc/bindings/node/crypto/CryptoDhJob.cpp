#include "CryptoDhJob.h"
#include "NodeCryptoJob.h"
#include "NodeValidator.h"
#include "JSKeyObject.h"
#include "ErrorCode.h"

using namespace JSC;
using namespace ncrypto;

namespace Bun {

void DhJobCtx::runTask(JSGlobalObject* globalObject)
{
    // A failed derive must not leave its OpenSSL errors on the thread's error queue, where a
    // later unrelated operation would pick them up.
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;

    m_result = DHPointer::stateless(m_privateKey->asymmetricKey, m_publicKey->asymmetricKey);
    if (!m_result)
        m_opensslError = ERR_get_error();
}

JSValue DhJobCtx::createFailure(JSGlobalObject* globalObject, ThrowScope& scope) const
{
    if (m_opensslError)
        return createCryptoError(globalObject, scope, m_opensslError, nullptr);
    return createError(globalObject, ErrorCode::ERR_CRYPTO_OPERATION_FAILED, "Deriving bits failed"_s);
}

JSCallbackArgs DhJobCtx::runFromJS(JSGlobalObject* lexicalGlobalObject)
{
    VM& vm = lexicalGlobalObject->vm();
    ThrowScope scope = DECLARE_THROW_SCOPE(vm);

    if (!m_result) {
        JSValue err = createFailure(lexicalGlobalObject, scope);
        RETURN_IF_EXCEPTION(scope, {});
        return { err };
    }

    JSValue result = WebCore::createBuffer(lexicalGlobalObject, m_result.span());
    RETURN_IF_EXCEPTION(scope, {});
    return { jsNull(), result };
}

static KeyObject keyFromOption(JSGlobalObject* globalObject, ThrowScope& scope, JSValue value, CryptoKeyType type, ASCIILiteral name)
{
    auto prepared = type == CryptoKeyType::Private
        ? KeyObject::preparePrivateKey(globalObject, scope, value, name)
        : KeyObject::preparePublicOrPrivateKey(globalObject, scope, value, name);
    RETURN_IF_EXCEPTION(scope, {});

    if (prepared.keyData) {
        return KeyObject::create(type, WTF::move(*prepared.keyData));
    }

    RELEASE_AND_RETURN(scope, KeyObject::getPublicOrPrivateKey(globalObject, scope, prepared.keyDataView, type, prepared.formatType, prepared.encodingType, prepared.cipher, WTF::move(prepared.passphrase)));
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/crypto/diffiehellman.js#L289-L343
std::optional<DhJobCtx> DhJobCtx::fromJS(JSGlobalObject* globalObject, ThrowScope& scope, JSC::JSObject* options)
{
    VM& vm = globalObject->vm();

    JSValue privateKeyValue = options->get(globalObject, Identifier::fromString(vm, "privateKey"_s));
    RETURN_IF_EXCEPTION(scope, std::nullopt);
    JSValue publicKeyValue = options->get(globalObject, Identifier::fromString(vm, "publicKey"_s));
    RETURN_IF_EXCEPTION(scope, std::nullopt);

    if (privateKeyValue.isUndefinedOrNull()) {
        ERR::INVALID_ARG_VALUE(scope, globalObject, "options.privateKey"_s, privateKeyValue);
        return std::nullopt;
    }

    if (publicKeyValue.isUndefinedOrNull()) {
        ERR::INVALID_ARG_VALUE(scope, globalObject, "options.publicKey"_s, publicKeyValue);
        return std::nullopt;
    }

    JSKeyObject* privateKeyObject = dynamicDowncast<JSKeyObject>(privateKeyValue);
    if (privateKeyObject && privateKeyObject->handle().type() != CryptoKeyType::Private) {
        ERR::CRYPTO_INVALID_KEY_OBJECT_TYPE(scope, globalObject, privateKeyObject->handle().type(), "private"_s);
        return std::nullopt;
    }

    JSKeyObject* publicKeyObject = dynamicDowncast<JSKeyObject>(publicKeyValue);
    if (publicKeyObject && publicKeyObject->handle().type() == CryptoKeyType::Secret) {
        ERR::CRYPTO_INVALID_KEY_OBJECT_TYPE(scope, globalObject, publicKeyObject->handle().type(), "private or public"_s);
        return std::nullopt;
    }

    if (privateKeyObject && publicKeyObject) {
        static constexpr auto supportedKeyTypes = std::to_array<int>({ EVP_PKEY_DH,
            EVP_PKEY_EC,
            EVP_PKEY_X448,
            EVP_PKEY_X25519 });

        int privateKeyType = privateKeyObject->handle().asymmetricKey().id();
        int publicKeyType = publicKeyObject->handle().asymmetricKey().id();

        if (privateKeyType != publicKeyType || std::ranges::find(supportedKeyTypes, privateKeyType) == supportedKeyTypes.end()) {
            auto privateName = privateKeyObject->handle().asymmetricKeyType(globalObject).toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, std::nullopt);
            auto publicName = publicKeyObject->handle().asymmetricKeyType(globalObject).toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, std::nullopt);
            throwError(globalObject, scope, ErrorCode::ERR_CRYPTO_INCOMPATIBLE_KEY, makeString("Incompatible key types for Diffie-Hellman: "_s, privateName, " and "_s, publicName));
            return std::nullopt;
        }
    }

    KeyObject publicKey = keyFromOption(globalObject, scope, publicKeyValue, CryptoKeyType::Public, "options.publicKey"_s);
    RETURN_IF_EXCEPTION(scope, std::nullopt);
    KeyObject privateKey = keyFromOption(globalObject, scope, privateKeyValue, CryptoKeyType::Private, "options.privateKey"_s);
    RETURN_IF_EXCEPTION(scope, std::nullopt);

    return DhJobCtx(privateKey.data(), publicKey.data());
}

JSC_DEFINE_HOST_FUNCTION(jsDiffieHellman, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = lexicalGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue optionsValue = callFrame->argument(0);
    V::validateObject(scope, lexicalGlobalObject, optionsValue, "options"_s);
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* options = optionsValue.getObject();

    JSValue callbackValue = callFrame->argument(1);
    if (!callbackValue.isUndefined()) {
        V::validateFunction(scope, lexicalGlobalObject, callbackValue, "callback"_s);
        RETURN_IF_EXCEPTION(scope, {});
    }

    std::optional<DhJobCtx> ctx = DhJobCtx::fromJS(lexicalGlobalObject, scope, options);
    EXCEPTION_ASSERT(ctx.has_value() == !scope.exception());
    RETURN_IF_EXCEPTION(scope, {});

    if (!callbackValue.isUndefined()) {
        NodeCryptoJob::schedule<DhJobCtx>(lexicalGlobalObject, AsyncHooksEvent::DeriveBitsRequest, callbackValue, WTF::move(*ctx));
        return JSValue::encode(jsUndefined());
    }

    ctx->runTask(lexicalGlobalObject);

    if (!ctx->m_result) {
        JSValue err = ctx->createFailure(lexicalGlobalObject, scope);
        RETURN_IF_EXCEPTION(scope, {});
        return throwVMError(lexicalGlobalObject, scope, err);
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(WebCore::createBuffer(lexicalGlobalObject, ctx->m_result.span())));
}

} // namespace Bun
