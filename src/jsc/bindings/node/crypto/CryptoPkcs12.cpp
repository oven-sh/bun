#include "CryptoPkcs12.h"
#include "CryptoUtil.h"
#include "ErrorCode.h"
#include "JSPrivateKeyObject.h"
#include "JSX509Certificate.h"
#include "KeyObject.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/ObjectConstructor.h>
#include <openssl/pkcs8.h>
#include <wtf/Scope.h>

using namespace JSC;
using namespace ncrypto;

namespace Bun {

// parsePKCS12(bundle: ArrayBufferView, passphrase?: ArrayBufferView without a NUL byte)
// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_pkcs12.cc
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsParsePKCS12, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = lexicalGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    ClearErrorOnReturn clearErrorOnReturn;

    auto* bundleView = dynamicDowncast<JSArrayBufferView>(callFrame->argument(0));
    if (!bundleView)
        return ERR::INVALID_ARG_INSTANCE(scope, lexicalGlobalObject, "bundle"_s, "Buffer, TypedArray, or DataView"_s, callFrame->argument(0));
    auto bundle = bundleView->span();
    Vector<uint8_t> passphrase;
    auto clearPassphrase = makeScopeExit([&] { OPENSSL_cleanse(passphrase.begin(), passphrase.size()); });
    if (auto* passphraseView = dynamicDowncast<JSArrayBufferView>(callFrame->argument(1))) {
        if (!passphrase.tryReserveInitialCapacity(passphraseView->byteLength() + 1)) {
            throwOutOfMemoryError(lexicalGlobalObject, scope);
            return {};
        }
        passphrase.append(passphraseView->span());
        passphrase.append(0);
    }

    const uint8_t* cursor = bundle.data();
    DeleteFnPtr<PKCS12, PKCS12_free> pkcs12(d2i_PKCS12(nullptr, &cursor, bundle.size()));
    EVP_PKEY* rawKey = nullptr;
    X509* rawCertificate = nullptr;
    STACK_OF(X509)* additional = nullptr;
    if (!pkcs12 || !PKCS12_parse(pkcs12.get(), passphrase.isEmpty() ? nullptr : reinterpret_cast<const char*>(passphrase.begin()), &rawKey, &rawCertificate, &additional)) {
        uint32_t error = ERR_get_error();
        if (!pkcs12 || (ERR_GET_LIB(error) == ERR_LIB_PKCS8 && ERR_GET_REASON(error) == PKCS8_R_BAD_PKCS12_DATA))
            return ERR::CRYPTO_OPERATION_FAILED(scope, lexicalGlobalObject, "Input is not a valid PKCS#12 structure"_s);
        throwCryptoError(lexicalGlobalObject, scope, error, "Unable to parse PKCS#12 data");
        return {};
    }
    EVPKeyPointer key(rawKey);
    X509Pointer certificate(rawCertificate);
    auto freeAdditional = makeScopeExit([&] { sk_X509_pop_free(additional, X509_free); });

    JSValue keyValue = jsNull();
    if (key)
        keyValue = JSPrivateKeyObject::create(vm, globalObject->m_JSPrivateKeyObjectClassStructure.get(globalObject), lexicalGlobalObject, KeyObject::create(CryptoKeyType::Private, WTF::move(key)));

    auto* certificateStructure = globalObject->m_JSX509CertificateClassStructure.get(globalObject);
    JSValue certificateValue = jsNull();
    if (certificate) {
        certificateValue = JSX509Certificate::create(vm, certificateStructure, lexicalGlobalObject, WTF::move(certificate));
        RETURN_IF_EXCEPTION(scope, {});
    }

    auto* additionalValue = constructEmptyArray(lexicalGlobalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    for (unsigned i = 0; X509* next = sk_X509_shift(additional); ++i) {
        auto* item = JSX509Certificate::create(vm, certificateStructure, lexicalGlobalObject, X509Pointer(next));
        RETURN_IF_EXCEPTION(scope, {});
        additionalValue->putDirectIndex(lexicalGlobalObject, i, item);
        RETURN_IF_EXCEPTION(scope, {});
    }

    auto* result = constructEmptyObject(lexicalGlobalObject);
    putDirectNamed(vm, result, "privateKey"_s, keyValue);
    putDirectNamed(vm, result, "certificate"_s, certificateValue);
    putDirectNamed(vm, result, "additionalCertificates"_s, additionalValue);
    return JSValue::encode(result);
}

} // namespace Bun
