#include "root.h"

#include "CryptoAlgorithmChaCha20Poly1305.h"
#include "CryptoKeyAES.h"
#include "CryptoKeyAKP.h"
#include "CryptoKeyEC.h"
#include "CryptoKeyHMAC.h"
#include "CryptoKeyOKP.h"
#include "CryptoKeyRSA.h"
#include "CryptoKeyRSAComponents.h"
#include "CryptoKeyRaw.h"
#include "JSCryptoKey.h"
#include "JSKeyObject.h"
#include "JSPrivateKeyObject.h"
#include "JSPublicKeyObject.h"
#include "JSSecretKeyObject.h"
#include "JSX509Certificate.h"
#include "OpenSSLUtilities.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include "ncrypto.h"
#include <JavaScriptCore/JSCInlines.h>

namespace Bun {

using namespace JSC;
using namespace WebCore;

template<typename Enum>
static constexpr bool countUpFromZero(std::initializer_list<Enum> values)
{
    return std::ranges::all_of(values, [next = 0](Enum value) mutable { return static_cast<int>(value) == next++; });
}

// As in CryptoKey.rs.
static_assert([] { using enum CryptoKeyType; return countUpFromZero({ Public, Private, Secret }) && static_cast<int>(Secret) == cryptoKeyTypeMaximumValue; }());
static_assert([] { using enum CryptoKeyClass; return countUpFromZero({ AES, AKP, EC, HMAC, OKP, RSA, Raw }); }());
static_assert([] {
    using enum CryptoAlgorithmIdentifier;
    return countUpFromZero({ None, RSAES_PKCS1_v1_5, RSASSA_PKCS1_v1_5, RSA_PSS, RSA_OAEP, ECDSA, ECDH, AES_CTR, AES_CBC, AES_GCM, AES_CFB, AES_KW, HMAC, SHA_1, SHA_224, SHA_256, SHA_384, SHA_512,
        SHA3_256, SHA3_384, SHA3_512, HKDF, PBKDF2, Ed25519, X25519, ChaCha20_Poly1305, ML_DSA_44, ML_DSA_65, ML_DSA_87, ML_KEM_768, ML_KEM_1024 });
}());

class KeyParts {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(KeyParts);

public:
    ~KeyParts()
    {
        for (auto& part : m_parts)
            OPENSSL_cleanse(part.mutableSpan().data(), part.size());
    }

    void add(std::span<const uint8_t> part)
    {
        m_parts.constructAndAppend();
        m_isComplete &= m_parts.last().tryAppend(part);
    }

    const Vector<Vector<uint8_t>>& all() const { return m_parts; }
    static KeyParts* releaseIfComplete(std::unique_ptr<KeyParts>&& parts) { return parts->m_isComplete ? parts.release() : nullptr; }

private:
    Vector<Vector<uint8_t>> m_parts;
    bool m_isComplete { true };
};

static KeyParts* onePart(std::span<const uint8_t> part)
{
    auto parts = makeUnique<KeyParts>();
    parts->add(part);
    return KeyParts::releaseIfComplete(WTF::move(parts));
}

extern "C" void Bun__KeyParts__delete(KeyParts* parts) { delete parts; }
extern "C" size_t Bun__KeyParts__count(const KeyParts& parts) { return parts.all().size(); }

extern "C" FfiSlice<uint8_t> Bun__KeyParts__at(const KeyParts& parts, size_t index)
{
    auto part = parts.all()[index].span();
    return { part.data(), part.size() };
}

extern "C" bool Bun__JSX509Certificate__isInstance(EncodedJSValue value) { return !!dynamicDowncast<JSX509Certificate>(JSValue::decode(value)); }

extern "C" KeyParts* Bun__JSX509Certificate__export(JSX509Certificate* certificate)
{
    uint8_t* der = nullptr;
    int size = i2d_X509(certificate->m_x509.get(), &der);
    if (size <= 0)
        return nullptr;
    KeyParts* parts = onePart({ der, static_cast<size_t>(size) });
    OPENSSL_free(der);
    return parts;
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

extern "C" KeyParts* Bun__JSKeyObject__export(JSKeyObject* keyObject)
{
    auto& handle = keyObject->handle();
    if (handle.type() == CryptoKeyType::Secret)
        return onePart(handle.symmetricKey().span());
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    auto* key = handle.asymmetricKey().get();
    auto bio = ncrypto::BIOPointer::NewMem();
    if (!(handle.type() == CryptoKeyType::Public ? PEM_write_bio_PUBKEY(bio.get(), key) : PEM_write_bio_PrivateKey(bio.get(), key, nullptr, nullptr, 0, nullptr, nullptr)))
        return nullptr;
    const uint8_t* pem = nullptr;
    size_t size = 0;
    BIO_mem_contents(bio.get(), &pem, &size);
    return onePart({ pem, size });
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

struct CryptoKeyProperties {
    CryptoKeyUsageBitmap usages;
    CryptoKeyClass keyClass;
    CryptoAlgorithmIdentifier algorithm;
    CryptoAlgorithmIdentifier hash; // `None` unless the class is HMAC or RSA.
    bool isPrivate;
    bool isExtractable;
    uint32_t lengthBits; // Zero unless it is an HMAC key whose length is no multiple of 8.
};

extern "C" bool WebCore__JSCryptoKey__isInstance(EncodedJSValue value) { return !!dynamicDowncast<JSCryptoKey>(JSValue::decode(value)); }
extern "C" bool WebCore__JSCryptoKey__isExtractable(JSCryptoKey* key) { return key->wrapped().extractable(); }

static bool exportCryptoKey(const CryptoKey& key, CryptoKeyProperties& properties, KeyParts& parts)
{
    RELEASE_ASSERT(key.algorithmIdentifier() <= CryptoAlgorithmIdentifier::ML_KEM_1024);
    properties = { key.usagesBitmap(), key.keyClass(), key.algorithmIdentifier(), CryptoAlgorithmIdentifier::None, key.type() == CryptoKeyType::Private, key.extractable(), 0 };
    auto addExported = [&](ExceptionOr<Vector<uint8_t>>&& exported) {
        if (exported.hasException())
            return false;
        parts.add(exported.returnValue().span());
        return true;
    };
    switch (key.keyClass()) {
    case CryptoKeyClass::HMAC:
        properties.hash = downcast<CryptoKeyHMAC>(key).hashAlgorithmIdentifier();
        if (auto lengthBits = downcast<CryptoKeyHMAC>(key).lengthBits(); lengthBits % 8)
            properties.lengthBits = lengthBits;
        parts.add(downcast<CryptoKeyHMAC>(key).key().span());
        return true;
    case CryptoKeyClass::AES:
        parts.add(downcast<CryptoKeyAES>(key).key().span());
        return true;
    case CryptoKeyClass::Raw:
        parts.add(downcast<CryptoKeyRaw>(key).key().span());
        return true;
    case CryptoKeyClass::OKP:
        parts.add(downcast<CryptoKeyOKP>(key).platformKey().span());
        return true;
    case CryptoKeyClass::EC:
        parts.add(byteCast<uint8_t>(downcast<CryptoKeyEC>(key).namedCurveString().span8()));
        if (!properties.isPrivate)
            return addExported(downcast<CryptoKeyEC>(key).exportRaw());
        // Not exportPkcs8(): the clone keeps the encoding that the key came with.
        if (auto der = marshalEVPKey(downcast<CryptoKeyEC>(key).platformKey(), false))
            return addExported(WTF::move(*der));
        return false;
    case CryptoKeyClass::AKP:
        // PKCS#8 embeds the FIPS 203/204 seed when the key has one, so the clone can export it too.
        return addExported(properties.isPrivate ? downcast<CryptoKeyAKP>(key).exportPkcs8() : downcast<CryptoKeyAKP>(key).exportRawPublic());
    case CryptoKeyClass::RSA: {
        if (!downcast<CryptoKeyRSA>(key).isRestrictedToHash(properties.hash))
            properties.hash = CryptoAlgorithmIdentifier::None;
        auto components = downcast<CryptoKeyRSA>(key).exportData();
        if (!components)
            return false;
        properties.isPrivate = components->type() == CryptoKeyRSAComponents::Type::Private;
        parts.add(components->modulus().span());
        parts.add(components->exponent().span());
        if (!properties.isPrivate)
            return true;
        parts.add(components->privateExponent().span());
        if (!components->hasAdditionalPrivateKeyParameters())
            return true;
        parts.add(components->firstPrimeInfo().primeFactor.span());
        parts.add(components->firstPrimeInfo().factorCRTExponent.span());
        auto addPrime = [&](const CryptoKeyRSAComponents::PrimeInfo& prime) {
            parts.add(prime.primeFactor.span());
            parts.add(prime.factorCRTExponent.span());
            parts.add(prime.factorCRTCoefficient.span());
        };
        addPrime(components->secondPrimeInfo());
        for (auto& prime : components->otherPrimeInfos())
            addPrime(prime);
        return true;
    }
    }
    RELEASE_ASSERT_NOT_REACHED();
}

extern "C" KeyParts* WebCore__JSCryptoKey__export(JSCryptoKey* key, CryptoKeyProperties& properties)
{
    auto parts = makeUnique<KeyParts>();
    return exportCryptoKey(key->wrapped(), properties, *parts) ? KeyParts::releaseIfComplete(WTF::move(parts)) : nullptr;
}

static std::unique_ptr<CryptoKeyRSAComponents> rsaComponents(bool isPrivate, Vector<Vector<uint8_t>>& parts)
{
    if (!isPrivate)
        return parts.size() == 2 ? CryptoKeyRSAComponents::createPublic(parts[0], parts[1]) : nullptr;
    if (parts.size() == 3)
        return CryptoKeyRSAComponents::createPrivate(parts[0], parts[1], parts[2]);
    if (parts.size() < 8)
        return nullptr;
    Vector<CryptoKeyRSAComponents::PrimeInfo> otherPrimes;
    for (size_t i = 8; i + 3 <= parts.size(); i += 3)
        otherPrimes.append({ parts[i], parts[i + 1], parts[i + 2] });
    return CryptoKeyRSAComponents::createPrivateWithAdditionalData(parts[0], parts[1], parts[2], { parts[3], parts[4], {} }, { parts[5], parts[6], parts[7] }, otherPrimes);
}

static RefPtr<CryptoKey> importCryptoKey(const CryptoKeyProperties& properties, const String& curve, Vector<Vector<uint8_t>>&& parts)
{
    auto [usages, keyClass, algorithm, hash, isPrivate, isExtractable, lengthBits] = properties;
    if (parts.isEmpty())
        return nullptr;
    auto&& key = WTF::move(parts[0]);
    switch (keyClass) {
    case CryptoKeyClass::HMAC:
        return digestAlgorithm(hash) ? CryptoKeyHMAC::importRaw(lengthBits, hash, WTF::move(key), isExtractable, usages) : nullptr;
    case CryptoKeyClass::AES:
        return CryptoKeyAES::isValidAESAlgorithm(algorithm) ? CryptoKeyAES::importRaw(algorithm, WTF::move(key), isExtractable, usages) : nullptr;
    case CryptoKeyClass::Raw:
        if (!CryptoKeyRaw::isValidRawAlgorithm(algorithm) || (algorithm == CryptoAlgorithmIdentifier::ChaCha20_Poly1305 && key.size() * 8 != CryptoAlgorithmChaCha20Poly1305::s_keyLengthBits))
            return nullptr;
        return CryptoKeyRaw::create(algorithm, WTF::move(key), usages, isExtractable);
    case CryptoKeyClass::OKP:
        if (algorithm == CryptoAlgorithmIdentifier::X25519)
            return CryptoKeyOKP::create(algorithm, CryptoKeyOKP::NamedCurve::X25519, isPrivate ? CryptoKeyType::Private : CryptoKeyType::Public, WTF::move(key), isExtractable, usages);
        return algorithm == CryptoAlgorithmIdentifier::Ed25519 ? CryptoKeyOKP::importRaw(algorithm, CryptoKeyOKP::NamedCurve::Ed25519, WTF::move(key), isExtractable, usages) : nullptr;
    case CryptoKeyClass::EC:
        if (!CryptoKeyEC::isValidECAlgorithm(algorithm))
            return nullptr;
        return isPrivate ? CryptoKeyEC::importPkcs8(algorithm, curve, WTF::move(key), isExtractable, usages) : CryptoKeyEC::importRaw(algorithm, curve, WTF::move(key), isExtractable, usages);
    case CryptoKeyClass::AKP:
        if (!CryptoKeyAKP::isMlDsa(algorithm) && !CryptoKeyAKP::isMlKem(algorithm))
            return nullptr;
        return isPrivate ? CryptoKeyAKP::importPkcs8(algorithm, WTF::move(key), isExtractable, usages, nullptr) : CryptoKeyAKP::importRawPublic(algorithm, WTF::move(key), isExtractable, usages);
    case CryptoKeyClass::RSA: {
        auto components = CryptoKeyRSA::isValidRSAAlgorithm(algorithm) && digestAlgorithm(hash) ? rsaComponents(isPrivate, parts) : nullptr;
        return components ? CryptoKeyRSA::create(algorithm, hash, true, *components, isExtractable, usages) : nullptr;
    }
    }
    RELEASE_ASSERT_NOT_REACHED();
}

extern "C" EncodedJSValue WebCore__JSCryptoKey__tryImport(JSGlobalObject* globalObject, const CryptoKeyProperties& properties, JSString* curve, const FfiSlice<FfiSlice<uint8_t>>& parts)
{
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    auto key = importCryptoKey(properties, curve ? curve->tryGetValue().data : String(), WTF::map(parts.span(), [](const FfiSlice<uint8_t>& part) { return Vector<uint8_t>(part.span()); }));
    if (!key)
        return {};
    // A JSCryptoKey reports no memory when it is marked.
    for (auto& part : parts.span())
        globalObject->vm().heap.deprecatedReportExtraMemory(part.len);
    return JSValue::encode(toJS(globalObject, defaultGlobalObject(globalObject), *key));
}

}
