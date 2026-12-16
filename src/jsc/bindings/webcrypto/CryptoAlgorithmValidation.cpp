#include "config.h"
#include "CryptoAlgorithmValidation.h"

#if ENABLE(WEB_CRYPTO)

#include "CryptoAlgorithmRegistry.h"
#include "CryptoKeyAES.h"
#include "CryptoKeyEC.h"
#include "OpenSSLUtilities.h"
#include <openssl/digest.h>
#include <wtf/text/MakeString.h>

namespace WebCore::CryptoAlgorithmValidation {

using Identifier = CryptoAlgorithmIdentifier;
using Format = CryptoKeyFormat;

namespace {

enum class Family : uint8_t {
    RSA,
    EC,
    OKP,
    AKP,
    AES,
    ChaCha20,
    HMAC,
    KDF,
    Other,
};

struct Usages {
    CryptoKeyUsageBitmap publicKey;
    CryptoKeyUsageBitmap privateOrSecretKey;
};

}

static Family algorithmFamily(Identifier identifier)
{
    switch (identifier) {
    case Identifier::RSASSA_PKCS1_v1_5:
    case Identifier::RSA_PSS:
    case Identifier::RSA_OAEP:
        return Family::RSA;
    case Identifier::ECDSA:
    case Identifier::ECDH:
        return Family::EC;
    case Identifier::Ed25519:
    case Identifier::X25519:
        return Family::OKP;
    case Identifier::ML_DSA_44:
    case Identifier::ML_DSA_65:
    case Identifier::ML_DSA_87:
    case Identifier::ML_KEM_768:
    case Identifier::ML_KEM_1024:
        return Family::AKP;
    case Identifier::AES_CTR:
    case Identifier::AES_CBC:
    case Identifier::AES_GCM:
    case Identifier::AES_CFB:
    case Identifier::AES_KW:
        return Family::AES;
    case Identifier::ChaCha20_Poly1305:
        return Family::ChaCha20;
    case Identifier::HMAC:
        return Family::HMAC;
    case Identifier::HKDF:
    case Identifier::PBKDF2:
        return Family::KDF;
    default:
        return Family::Other;
    }
}

static Usages supportedUsages(Identifier identifier)
{
    switch (identifier) {
    case Identifier::RSA_OAEP:
        return { CryptoKeyUsageEncrypt | CryptoKeyUsageWrapKey, CryptoKeyUsageDecrypt | CryptoKeyUsageUnwrapKey };
    case Identifier::RSASSA_PKCS1_v1_5:
    case Identifier::RSA_PSS:
    case Identifier::ECDSA:
    case Identifier::Ed25519:
    case Identifier::ML_DSA_44:
    case Identifier::ML_DSA_65:
    case Identifier::ML_DSA_87:
        return { CryptoKeyUsageVerify, CryptoKeyUsageSign };
    case Identifier::ECDH:
    case Identifier::X25519:
    case Identifier::HKDF:
    case Identifier::PBKDF2:
        return { 0, CryptoKeyUsageDeriveKey | CryptoKeyUsageDeriveBits };
    case Identifier::ML_KEM_768:
    case Identifier::ML_KEM_1024:
        return { CryptoKeyUsageEncapsulateKey | CryptoKeyUsageEncapsulateBits, CryptoKeyUsageDecapsulateKey | CryptoKeyUsageDecapsulateBits };
    case Identifier::AES_KW:
        return { 0, CryptoKeyUsageWrapKey | CryptoKeyUsageUnwrapKey };
    case Identifier::AES_CTR:
    case Identifier::AES_CBC:
    case Identifier::AES_GCM:
    case Identifier::AES_CFB:
    case Identifier::ChaCha20_Poly1305:
        return { 0, CryptoKeyUsageEncrypt | CryptoKeyUsageDecrypt | CryptoKeyUsageWrapKey | CryptoKeyUsageUnwrapKey };
    case Identifier::HMAC:
        return { 0, CryptoKeyUsageSign | CryptoKeyUsageVerify };
    default:
        return { 0, 0 };
    }
}

static String algorithmDisplayName(Identifier identifier)
{
    return CryptoAlgorithmRegistry::singleton().name(identifier);
}

static ASCIILiteral typeName(CryptoKeyType type)
{
    switch (type) {
    case CryptoKeyType::Public:
        return "public"_s;
    case CryptoKeyType::Private:
        return "private"_s;
    case CryptoKeyType::Secret:
        return "secret"_s;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

ASCIILiteral formatName(Format format)
{
    switch (format) {
    case Format::Raw:
        return "raw"_s;
    case Format::Spki:
        return "spki"_s;
    case Format::Pkcs8:
        return "pkcs8"_s;
    case Format::Jwk:
        return "jwk"_s;
    case Format::RawSecret:
        return "raw-secret"_s;
    case Format::RawPublic:
        return "raw-public"_s;
    case Format::RawSeed:
        return "raw-seed"_s;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static Result allowedUsages(Identifier identifier, CryptoKeyUsageBitmap usages, CryptoKeyUsageBitmap allowed)
{
    if (!(usages & ~allowed))
        return std::nullopt;
    return Exception { SyntaxError, makeString("Unsupported key usage for "_s, algorithmFamily(identifier) == Family::KDF ? "a "_s : ""_s, algorithmDisplayName(identifier), " key"_s) };
}

Result keyUsages(Identifier identifier, CryptoKeyType type, CryptoKeyUsageBitmap usages)
{
    auto allowed = supportedUsages(identifier);
    return allowedUsages(identifier, usages, type == CryptoKeyType::Public ? allowed.publicKey : allowed.privateOrSecretKey);
}

static Result exactLength(const Vector<uint8_t>& bytes, ASCIILiteral name, size_t length)
{
    if (bytes.size() == length)
        return std::nullopt;
    return Exception { OperationError, makeString(name, " must contain exactly "_s, length, " bytes"_s) };
}

static Result maxLength(const Vector<uint8_t>& bytes, ASCIILiteral name, size_t length)
{
    if (bytes.size() <= length)
        return std::nullopt;
    return Exception { OperationError, makeString(name, " must be at most "_s, length, " bytes"_s) };
}

Result cipherParameters(const CryptoAlgorithmParameters& parameters)
{
    if (auto* cbc = std::get_if<CryptoAlgorithmAesCbcCfbParams>(&parameters.dictionary))
        return exactLength(cbc->iv, "algorithm.iv"_s, 16);
    if (auto* ctr = std::get_if<CryptoAlgorithmAesCtrParams>(&parameters.dictionary)) {
        if (auto error = exactLength(ctr->counter, "algorithm.counter"_s, 16))
            return error;
        if (!ctr->length || ctr->length > 128)
            return Exception { OperationError, "AES-CTR algorithm.length must be between 1 and 128"_s };
        return std::nullopt;
    }
    if (auto* aead = std::get_if<CryptoAlgorithmAeadParams>(&parameters.dictionary)) {
        bool tagLengthIsValid = aead->tagLength == 128;
        if (parameters.identifier == Identifier::ChaCha20_Poly1305) {
            if (auto error = exactLength(aead->iv, "algorithm.iv"_s, 12))
                return error;
        } else {
            for (uint8_t tagLength : { 32, 64, 96, 104, 112, 120 })
                tagLengthIsValid |= aead->tagLength == tagLength;
        }
        if (!tagLengthIsValid)
            return Exception { OperationError, makeString(aead->tagLength, " is not a valid "_s, algorithmDisplayName(parameters.identifier), " tag length"_s) };
    }
    return std::nullopt;
}

Result signParameters(const CryptoAlgorithmParameters& parameters)
{
    if (auto* mlDsa = std::get_if<CryptoAlgorithmMlDsaParams>(&parameters.dictionary))
        return maxLength(mlDsa->context, "ContextParams.context"_s, 255);
    return std::nullopt;
}

Result digestParameters(const CryptoAlgorithmParameters& parameters)
{
    auto* xof = std::get_if<CryptoAlgorithmXofParams>(&parameters.dictionary);
    if (!xof)
        return std::nullopt;
    switch (parameters.identifier) {
    case Identifier::KT128:
    case Identifier::KT256:
        if (auto error = maxLength(xof->customization, "KangarooTwelveParams.customization"_s, 512))
            return error;
        if (!xof->outputLength || xof->outputLength % 8)
            return Exception { OperationError, "Invalid KangarooTwelveParams outputLength"_s };
        break;
    default:
        if (xof->domainSeparation < 0x01 || xof->domainSeparation > 0x7F)
            return Exception { OperationError, "TurboShakeParams.domainSeparation must be in range 0x01-0x7f"_s };
        if (!xof->outputLength || xof->outputLength % 8)
            return Exception { OperationError, "Invalid TurboShakeParams outputLength"_s };
        break;
    }
    return std::nullopt;
}

static Result namedCurve(const CryptoAlgorithmParameters& parameters)
{
    auto* ec = std::get_if<CryptoAlgorithmEcKeyParams>(&parameters.dictionary);
    if (ec && !CryptoKeyEC::namedCurveIsSupported(ec->namedCurve))
        return Exception { NotSupportedError, "Unrecognized namedCurve"_s };
    return std::nullopt;
}

Result generateParameters(const CryptoAlgorithmParameters& parameters)
{
    if (auto* aes = std::get_if<CryptoAlgorithmAesKeyParams>(&parameters.dictionary)) {
        if (!CryptoKeyAES::lengthIsValid(aes->length))
            return Exception { OperationError, "AES key length must be 128, 192, or 256 bits"_s };
        return std::nullopt;
    }
    if (auto* hmac = std::get_if<CryptoAlgorithmHmacKeyParams>(&parameters.dictionary)) {
        if (hmac->length == 0u)
            return Exception { OperationError, "HmacKeyGenParams.length cannot be 0"_s };
        bool isSHA3 = hmac->hashIdentifier == Identifier::SHA3_256 || hmac->hashIdentifier == Identifier::SHA3_384 || hmac->hashIdentifier == Identifier::SHA3_512;
        if (!hmac->length && isSHA3)
            return Exception { NotSupportedError, "Explicit algorithm length member is required"_s };
        return std::nullopt;
    }
    if (auto* rsa = std::get_if<CryptoAlgorithmRsaHashedKeyGenParams>(&parameters.dictionary)) {
        if (rsa->modulusLength < 512)
            return Exception { OperationError, "algorithm.modulusLength must be at least 512"_s };
        uint32_t exponent = 0;
        for (auto byte : rsa->publicExponent) {
            if (exponent >> 24)
                return Exception { OperationError, "algorithm.publicExponent must fit in an unsigned 32-bit integer"_s };
            exponent = exponent << 8 | byte;
        }
        if (exponent < 3)
            return Exception { OperationError, "algorithm.publicExponent must be at least 3"_s };
        if (!(exponent % 2))
            return Exception { OperationError, "algorithm.publicExponent must be odd"_s };
        return std::nullopt;
    }
    return namedCurve(parameters);
}

Result importParameters(const CryptoAlgorithmParameters& parameters)
{
    if (auto* hmac = std::get_if<CryptoAlgorithmHmacKeyParams>(&parameters.dictionary); hmac && hmac->length == 0u)
        return Exception { DataError, "HmacImportParams.length cannot be 0"_s };
    return namedCurve(parameters);
}

Result deriveParameters(const CryptoAlgorithmParameters& parameters, std::optional<size_t> length)
{
    if (auto* ecdh = std::get_if<CryptoAlgorithmEcdhKeyDeriveParams>(&parameters.dictionary)) {
        if (ecdh->publicKey->type() != CryptoKeyType::Public)
            return Exception { InvalidAccessError, "algorithm.public must be a public key"_s };
        if (ecdh->publicKey->algorithmIdentifier() != parameters.identifier)
            return Exception { InvalidAccessError, "key algorithm mismatch"_s };
        return std::nullopt;
    }
    if (!length)
        return Exception { OperationError, "length cannot be null"_s };
    if (*length % 8)
        return Exception { OperationError, "length must be a multiple of 8"_s };
    if (auto* hkdf = std::get_if<CryptoAlgorithmHkdfParams>(&parameters.dictionary)) {
        auto* md = digestAlgorithm(hkdf->hashIdentifier);
        if (md && *length > 255 * EVP_MD_size(md) * 8)
            return Exception { OperationError, "length exceeds the maximum derived bit length"_s };
        return maxLength(hkdf->info, "algorithm.info"_s, 1024);
    }
    if (auto* pbkdf2 = std::get_if<CryptoAlgorithmPbkdf2Params>(&parameters.dictionary)) {
        if (!pbkdf2->iterations)
            return Exception { OperationError, "iterations cannot be zero"_s };
        if (*length && pbkdf2->iterations > static_cast<unsigned long>(std::numeric_limits<int32_t>::max()))
            return Exception { OperationError, "iterations exceeds the implementation limit"_s };
    }
    return std::nullopt;
}

Result deriveBits(const CryptoAlgorithmParameters& parameters, const CryptoKey& baseKey, std::optional<size_t> length)
{
    if (auto error = deriveParameters(parameters, length))
        return error;
    if (std::holds_alternative<CryptoAlgorithmEcdhKeyDeriveParams>(parameters.dictionary) && baseKey.type() != CryptoKeyType::Private)
        return Exception { InvalidAccessError, "baseKey must be a private key"_s };
    return std::nullopt;
}

static Result keyType(const CryptoKey& key, CryptoKeyType type)
{
    if (key.type() == type)
        return std::nullopt;
    return Exception { InvalidAccessError, makeString("Key must be a "_s, typeName(type), " key"_s) };
}

Result signOrVerify(const CryptoAlgorithmParameters& parameters, const CryptoKey& key, CryptoKeyUsageBitmap operation)
{
    if (parameters.identifier != Identifier::HMAC) {
        if (auto error = keyType(key, operation == CryptoKeyUsageSign ? CryptoKeyType::Private : CryptoKeyType::Public))
            return error;
    }
    return signParameters(parameters);
}

Result generateKey(const CryptoAlgorithmParameters& parameters, CryptoKeyUsageBitmap usages)
{
    auto allowed = supportedUsages(parameters.identifier);
    if (auto error = allowedUsages(parameters.identifier, usages, allowed.publicKey | allowed.privateOrSecretKey))
        return error;
    if (auto error = generateParameters(parameters))
        return error;
    if (!(usages & allowed.privateOrSecretKey))
        return Exception { SyntaxError, "Usages cannot be empty when creating a key."_s };
    return std::nullopt;
}

static Result jwkMembers(Identifier identifier, const JsonWebKey& jwk, bool extractable, CryptoKeyUsageBitmap usages)
{
    ASCIILiteral kty = "oct"_s;
    bool isComplete = !jwk.k.isNull();
    switch (algorithmFamily(identifier)) {
    case Family::RSA:
        kty = "RSA"_s;
        isComplete = !jwk.n.isNull() && !jwk.e.isNull()
            && (jwk.d.isNull() || !(jwk.p.isNull() || jwk.q.isNull() || jwk.dp.isNull() || jwk.dq.isNull() || jwk.qi.isNull()));
        break;
    case Family::EC:
        kty = "EC"_s;
        isComplete = !jwk.crv.isNull() && !jwk.x.isNull() && !jwk.y.isNull();
        break;
    case Family::OKP:
        kty = "OKP"_s;
        isComplete = !jwk.crv.isNull() && !jwk.x.isNull();
        break;
    case Family::AKP:
        kty = "AKP"_s;
        isComplete = !jwk.alg.isNull() && !jwk.pub.isNull();
        break;
    default:
        break;
    }
    if (jwk.kty.isNull())
        return Exception { DataError, "Invalid keyData"_s };
    if (jwk.kty != kty)
        return Exception { DataError, "Invalid JWK \"kty\" Parameter"_s };
    if (!isComplete)
        return Exception { DataError, "Invalid keyData"_s };
    auto use = supportedUsages(identifier).privateOrSecretKey & CryptoKeyUsageSign ? "sig"_s : "enc"_s;
    if (usages && !jwk.use.isNull() && jwk.use != use)
        return Exception { DataError, "Invalid JWK \"use\" Parameter"_s };
    if (jwk.hasDuplicateKeyOps)
        return Exception { DataError, "Duplicate key operation"_s };
    if (jwk.key_ops && (jwk.usages & usages) != usages)
        return Exception { DataError, "Key operations and usage mismatch"_s };
    if (jwk.ext == false && extractable)
        return Exception { DataError, "JWK \"ext\" Parameter and extractable mismatch"_s };
    return std::nullopt;
}

Result importKey(Format& format, const KeyData& data, const CryptoAlgorithmParameters& parameters, bool extractable, CryptoKeyUsageBitmap usages)
{
    auto identifier = parameters.identifier;
    auto family = algorithmFamily(identifier);
    if (auto error = importParameters(parameters))
        return error;

    auto unsupported = [&] {
        return Exception { NotSupportedError, makeString("Unable to import "_s, algorithmDisplayName(identifier), " using "_s, formatName(format), " format"_s) };
    };
    auto* jwk = std::get_if<JsonWebKey>(&data);

    switch (family) {
    case Family::KDF:
        if (format == Format::RawSecret)
            format = Format::Raw;
        if (extractable)
            return Exception { SyntaxError, makeString(algorithmDisplayName(identifier), " keys are not extractable"_s) };
        if (auto error = keyUsages(identifier, CryptoKeyType::Secret, usages))
            return error;
        if (format != Format::Raw)
            return unsupported();
        return std::nullopt;
    case Family::AES:
    case Family::ChaCha20:
    case Family::HMAC:
        if (auto error = keyUsages(identifier, CryptoKeyType::Secret, usages))
            return error;
        if (format != Format::Jwk && format != Format::RawSecret && (format != Format::Raw || family == Family::ChaCha20))
            return unsupported();
        break;
    case Family::RSA:
    case Family::EC:
    case Family::OKP:
    case Family::AKP: {
        bool hasRawPublic = family == Family::EC || family == Family::OKP;
        if (format == Format::RawPublic && hasRawPublic)
            format = Format::Raw;
        bool isPublic = true;
        switch (format) {
        case Format::Spki:
            break;
        case Format::Pkcs8:
            isPublic = false;
            break;
        case Format::Jwk:
            isPublic = (family == Family::AKP ? jwk->priv : jwk->d).isNull();
            break;
        case Format::Raw:
            if (!hasRawPublic)
                return unsupported();
            break;
        case Format::RawPublic:
        case Format::RawSeed:
            if (family != Family::AKP)
                return unsupported();
            isPublic = format == Format::RawPublic;
            break;
        case Format::RawSecret:
            return unsupported();
        }
        if (auto error = keyUsages(identifier, isPublic ? CryptoKeyType::Public : CryptoKeyType::Private, usages))
            return error;
        break;
    }
    case Family::Other:
        return unsupported();
    }

    if (jwk) {
        if (auto error = jwkMembers(identifier, *jwk, extractable, usages))
            return error;
    }
    return std::nullopt;
}

Result exportKey(Format& format, const CryptoKey& key)
{
    auto identifier = key.algorithmIdentifier();
    auto family = algorithmFamily(identifier);
    if (family == Family::KDF || family == Family::Other)
        return Exception { NotSupportedError, makeString(algorithmDisplayName(identifier), " key export is not supported"_s) };
    if (!key.extractable())
        return Exception { InvalidAccessError, "key is not extractable"_s };

    bool isSecret = key.type() == CryptoKeyType::Secret;
    switch (format) {
    case Format::Jwk:
        return std::nullopt;
    case Format::Spki:
        if (!isSecret)
            return keyType(key, CryptoKeyType::Public);
        break;
    case Format::Pkcs8:
        if (!isSecret)
            return keyType(key, CryptoKeyType::Private);
        break;
    case Format::RawSecret:
        if (isSecret)
            return std::nullopt;
        break;
    case Format::RawSeed:
        if (family == Family::AKP)
            return keyType(key, CryptoKeyType::Private);
        break;
    case Format::Raw:
        if (isSecret && family != Family::ChaCha20)
            return std::nullopt;
        [[fallthrough]];
    case Format::RawPublic:
        if (family == Family::EC || family == Family::OKP) {
            format = Format::Raw;
            return keyType(key, CryptoKeyType::Public);
        }
        if (family == Family::AKP && format == Format::RawPublic)
            return keyType(key, CryptoKeyType::Public);
        break;
    }
    return Exception { NotSupportedError, makeString("Unable to export "_s, algorithmDisplayName(identifier), ' ', typeName(key.type()), " key using "_s, formatName(format), " format"_s) };
}

} // namespace WebCore::CryptoAlgorithmValidation

#endif // ENABLE(WEB_CRYPTO)
