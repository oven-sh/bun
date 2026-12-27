#include "root.h"

#include "CryptoUtil.h"
#include "JSKeyObject.h"
#include "JSPrivateKeyObject.h"
#include "JSPublicKeyObject.h"
#include "JSSecretKeyObject.h"
#include "JSX509Certificate.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include "ncrypto.h"
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSONObject.h>
#include <openssl/aes.h>
#include <openssl/bytestring.h>
#include <wtf/Scope.h>
#include <wtf/unicode/UTF8Conversion.h>

namespace Bun {

using namespace JSC;
using namespace WebCore;

// As in src/webcrypto/algorithm.rs.
static_assert(std::to_underlying(CryptoKeyType::Public) == 0 && std::to_underlying(CryptoKeyType::Private) == 1 && std::to_underlying(CryptoKeyType::Secret) == 2);

// As in src/boringssl.
static_assert(sizeof(AES_KEY) == 244 && alignof(AES_KEY) == 4);
static_assert(sizeof(CBB) == 6 * sizeof(size_t) && alignof(CBB) == alignof(size_t));
static_assert(sizeof(CBS) == 2 * sizeof(size_t) && offsetof(CBS, len) == sizeof(size_t));
static_assert(sizeof(ASN1_TYPE) == 2 * sizeof(size_t) && offsetof(ASN1_TYPE, value) == sizeof(size_t));
static_assert(NID_ML_DSA_44 == 967 && NID_ML_DSA_65 == 968 && NID_ML_DSA_87 == 969 && NID_ML_KEM_768 == 970 && NID_ML_KEM_1024 == 966);
static_assert(OPENSSL_RSA_MAX_MODULUS_BITS == 16384);

class ExportedKey {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(ExportedKey);

public:
    static ExportedKey* tryCreate(std::span<const uint8_t> bytes)
    {
        auto key = makeUnique<ExportedKey>();
        return key->m_bytes.tryAppend(bytes) ? key.release() : nullptr;
    }

    ~ExportedKey() { OPENSSL_cleanse(m_bytes.mutableSpan().data(), m_bytes.size()); }

    std::span<const uint8_t> bytes() const { return m_bytes.span(); }

private:
    Vector<uint8_t> m_bytes;
};

extern "C" void Bun__ExportedKey__delete(ExportedKey* key) { delete key; }
extern "C" FfiSlice<uint8_t> Bun__ExportedKey__bytes(const ExportedKey& key) { return { key.bytes().data(), key.bytes().size() }; }

extern "C" bool Bun__JSX509Certificate__isInstance(EncodedJSValue value) { return !!dynamicDowncast<JSX509Certificate>(JSValue::decode(value)); }

extern "C" ExportedKey* Bun__JSX509Certificate__export(JSX509Certificate* certificate)
{
    uint8_t* der = nullptr;
    int size = i2d_X509(certificate->m_x509.get(), &der);
    if (size <= 0)
        return nullptr;
    ExportedKey* exported = ExportedKey::tryCreate({ der, static_cast<size_t>(size) });
    OPENSSL_free(der);
    return exported;
}

extern "C" EncodedJSValue Bun__JSX509Certificate__tryImport(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& der)
{
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    Vector<uint8_t> copy(der.span());
    const uint8_t* data = copy.span().data();
    ncrypto::X509Pointer certificate(d2i_X509(nullptr, &data, copy.size()));
    if (!certificate)
        return {};
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    return JSValue::encode(JSX509Certificate::create(globalObject->vm(), zigGlobalObject->m_JSX509CertificateClassStructure.get(zigGlobalObject), globalObject, WTF::move(certificate)));
}

extern "C" bool Bun__JSKeyObject__isInstance(EncodedJSValue value) { return !!dynamicDowncast<JSKeyObject>(JSValue::decode(value)); }
extern "C" CryptoKeyType Bun__JSKeyObject__type(JSKeyObject* keyObject) { return keyObject->handle().type(); }

extern "C" ExportedKey* Bun__JSKeyObject__export(JSKeyObject* keyObject)
{
    auto& handle = keyObject->handle();
    if (handle.type() == CryptoKeyType::Secret)
        return ExportedKey::tryCreate(handle.symmetricKey().span());
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    auto* key = handle.asymmetricKey().get();
    auto bio = ncrypto::BIOPointer::NewMem();
    if (!(handle.type() == CryptoKeyType::Public ? PEM_write_bio_PUBKEY(bio.get(), key) : PEM_write_bio_PrivateKey(bio.get(), key, nullptr, nullptr, 0, nullptr, nullptr)))
        return nullptr;
    const uint8_t* pem = nullptr;
    size_t size = 0;
    BIO_mem_contents(bio.get(), &pem, &size);
    return ExportedKey::tryCreate({ pem, size });
}

extern "C" EncodedJSValue Bun__JSKeyObject__tryImport(JSGlobalObject* globalObject, CryptoKeyType type, const FfiSlice<uint8_t>& key)
{
    VM& vm = globalObject->vm();
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    if (type == CryptoKeyType::Secret)
        return JSValue::encode(JSSecretKeyObject::create(vm, zigGlobalObject->m_JSSecretKeyObjectClassStructure.get(zigGlobalObject), globalObject, KeyObject::create(Vector<uint8_t>(key.span()))));
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    ncrypto::BIOPointer bio(BIO_new_mem_buf(key.ptr, key.len));
    if (!bio)
        return {};
    ncrypto::EVPKeyPointer parsed(type == CryptoKeyType::Public ? PEM_read_bio_PUBKEY(bio.get(), nullptr, nullptr, nullptr) : PEM_read_bio_PrivateKey(bio.get(), nullptr, nullptr, nullptr));
    if (!parsed)
        return {};
    auto keyObject = KeyObject::create(type, WTF::move(parsed));
    if (type == CryptoKeyType::Public)
        return JSValue::encode(JSPublicKeyObject::create(vm, zigGlobalObject->m_JSPublicKeyObjectClassStructure.get(zigGlobalObject), globalObject, WTF::move(keyObject)));
    return JSValue::encode(JSPrivateKeyObject::create(vm, zigGlobalObject->m_JSPrivateKeyObjectClassStructure.get(zigGlobalObject), globalObject, WTF::move(keyObject)));
}

extern "C" EVP_PKEY* Bun__JSKeyObject__asymmetricKey(JSKeyObject* keyObject)
{
    auto* key = keyObject->handle().asymmetricKey().get();
    return key ? EVP_PKEY_dup_ref(key) : nullptr;
}

extern "C" EncodedJSValue Bun__createCryptoError(JSGlobalObject* globalObject, uint32_t code)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue error = createCryptoError(globalObject, scope, code, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(error);
}

extern "C" EncodedJSValue Bun__tryParseSecretJSON(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& utf8)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    StringView json(byteCast<Latin1Character>(utf8.span()));
    Vector<char16_t> utf16;
    auto overwrite = makeScopeExit([&] { OPENSSL_cleanse(utf16.mutableSpan().data(), utf16.sizeInBytes()); });
    if (!json.containsOnlyASCII()) {
        if (!utf16.tryGrow(utf8.len)) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        json = std::span<const char16_t>(WTF::Unicode::convert(byteCast<char8_t>(utf8.span()), utf16.mutableSpan()).buffer);
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(JSONParse(globalObject, json)));
}

extern "C" void Bun__clearPrototypeOfParsedJSON(JSGlobalObject* globalObject, JSObject* object)
{
    object->setPrototypeDirect(globalObject->vm(), jsNull());
}

}
