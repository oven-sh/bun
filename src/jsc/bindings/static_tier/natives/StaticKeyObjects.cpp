// The asymmetric keys of node:crypto, and what it does with them. They are sealed, and all but the offers may run on any thread.
// Undefined leaves the call to the engine, which also has every key other than RSA, EC, Ed25519 and X25519.
#include "SealedKeys.h"
#include "StaticCrypto.h"

#ifdef HAS_STATIC_TIER

#include "CryptoGenEcKeyPair.h"
#include "CryptoGenNidKeyPair.h"
#include "CryptoGenRsaKeyPair.h"
#include "CryptoSignJob.h"
#include "CryptoUtil.h"
#include "JSPrivateKeyObject.h"
#include "JSPublicKeyObject.h"
#include "JSSecretKeyObject.h"
#include "JSSign.h"
#include "JSVerify.h"
#include "KeyObject.h"
#include "ZigGlobalObject.h"
#include <openssl/bytestring.h>
#include <openssl/ecdh.h>

namespace Bun::StaticTier::Natives::KeyObjects {

using Crypto::cryptoFailure;
using Crypto::RunningDigest;
using ncrypto::BignumPointer;
using ncrypto::EVPKeyPointer;
using WebCore::CryptoKeyType;

static ncrypto::Buffer<const unsigned char> borrow(std::span<const uint8_t> bytes) { return { bytes.data(), bytes.size() }; }

static std::optional<int> optionalOf(double x) { return std::isnan(x) ? std::nullopt : std::optional<int>(x); }

static Buffer bytesOf(const BIGNUM* number, size_t leastSize = 0)
{
    Buffer bytes(std::max<size_t>(leastSize, BN_num_bytes(number)));
    BN_bn2bin_padded(bytes.begin(), bytes.size(), number);
    return bytes;
}

static size_t sizeOfCoordinate(const EC_GROUP* group) { return (EC_GROUP_get_degree(group) + 7) / 8; }

// Keys

// As PKCS #8 or SPKI.
static std::optional<Buffer> marshal(const EVP_PKEY* key, bool isPrivate)
{
    bssl::ScopedCBB der;
    if (!key || !CBB_init(der.get(), 0) || !(isPrivate ? EVP_marshal_private_key : EVP_marshal_public_key)(der.get(), key))
        return std::nullopt;
    return Buffer(std::span(CBB_data(der.get()), CBB_len(der.get())));
}

static RefPtr<KeyObjectData> parse(std::span<const uint8_t> sealed)
{
    auto [der, isPrivate] = SealedKeys::unseal<bool>(sealed);
    CBS input(der.span());
    EVPKeyPointer key(isPrivate ? EVP_parse_private_key(&input) : EVP_parse_public_key(&input));
    OPENSSL_cleanse(der.begin(), der.size());
    if (!key)
        return nullptr;
    auto data = KeyObjectData::create(WTF::move(key));
    SealedKeys::Parsed<KeyObjectData>::add(sealed, data);
    return data;
}

static RefPtr<KeyObjectData> keyOf(Bytes sealed)
{
    auto key = SealedKeys::Parsed<KeyObjectData>::find(sealed);
    if (!key)
        key = parse(sealed);
    RELEASE_ASSERT(key);
    return key;
}

static ASCIILiteral nameOfType(int id)
{
    switch (id) {
    case EVP_PKEY_RSA:
        return "rsa"_s;
    case EVP_PKEY_EC:
        return "ec"_s;
    case EVP_PKEY_ED25519:
        return "ed25519"_s;
    case EVP_PKEY_X25519:
        return "x25519"_s;
    default:
        return {};
    }
}

// The sealed key and its "asymmetricKeyType". Undefined for one that could not be read back.
// That takes long, so it is not tried with a key that has passed the checks of the parser.
static Value describe(RefPtr<KeyObjectData> data, bool isPrivate, bool isChecked = true)
{
    auto& key = data->asymmetricKey;
    auto type = nameOfType(key.id());
    auto der = type.isNull() ? std::nullopt : marshal(key.get(), isPrivate);
    if (!der)
        return {};
    auto sealed = SealedKeys::seal(der->span(), isPrivate);
    OPENSSL_cleanse(der->begin(), der->size());
    if (isChecked && isPrivate == !!EVP_PKEY_has_private(key.get())) {
        ASSERT(parse(sealed.span()));
        SealedKeys::Parsed<KeyObjectData>::add(sealed.span(), WTF::move(data));
    } else if (!parse(sealed.span()))
        return {};
    return List { WTF::move(sealed), String(type) };
}

// The format and the type are those of EVPKeyPointer.
static EVPKeyPointer::PrivateKeyEncodingConfig encodingOf(EVPKeyPointer::PKFormatType format, EVPKeyPointer::PKEncodingType type, bool hasPassphrase, Bytes passphrase)
{
    EVPKeyPointer::PrivateKeyEncodingConfig config;
    config.format = format;
    config.type = type;
    if (hasPassphrase)
        config.passphrase = ncrypto::DataPointer::FromSpan(passphrase);
    return config;
}

// False if it needs a passphrase.
static Value keyParse(Bytes data, bool isPrivate, EVPKeyPointer::PKFormatType format, EVPKeyPointer::PKEncodingType type, bool hasPassphrase, Bytes passphrase)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    if (std::max(data.size(), passphrase.size()) > INT_MAX)
        return {};
    auto [key, failureMessage] = KeyObject::parse(data, isPrivate ? CryptoKeyType::Private : CryptoKeyType::Public, encodingOf(format, type, hasPassphrase, passphrase));
    if (key)
        return describe(KeyObjectData::create(WTF::move(key.value)), isPrivate);
    if (key.error == EVPKeyPointer::PKParseError::NEED_PASSPHRASE)
        return false;
    return cryptoFailure(key.openssl_error.value_or(0), failureMessage);
}

static Value keyWrite(Bytes sealed, bool isPrivate, EVPKeyPointer::PKFormatType format, EVPKeyPointer::PKEncodingType type, bool hasPassphrase, Bytes passphrase, StringView cipher)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto config = encodingOf(format, type, hasPassphrase, passphrase);
    if (hasPassphrase && !(config.cipher = ncrypto::Cipher::FromName(cipher)))
        return {};
    auto key = keyOf(sealed);
    auto written = isPrivate ? key->asymmetricKey.writePrivateKey(config) : key->asymmetricKey.writePublicKey(config);
    if (!written)
        return cryptoFailure(written.openssl_error.value_or(0), isPrivate ? "Failed to encode private key" : "Failed to encode public key");
    BUF_MEM* memory = written.value;
    return Crypto::asSecret(Buffer(std::span(byteCast<uint8_t>(memory->data), memory->length)));
}

static bool keysAreEqual(Bytes first, Bytes second)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    return EVP_PKEY_cmp(keyOf(first)->asymmetricKey.get(), keyOf(second)->asymmetricKey.get()) == 1;
}

// The name of the curve, or the bits of the modulus and the exponent.
static List keyDetails(Bytes sealed)
{
    auto key = keyOf(sealed);
    if (key->asymmetricKey.id() == EVP_PKEY_EC)
        return { String::fromLatin1(OBJ_nid2sn(EC_GROUP_get_curve_name(EC_KEY_get0_group(key->asymmetricKey)))) };
    auto* rsa = EVP_PKEY_get0_RSA(key->asymmetricKey.get());
    return { RSA_bits(rsa), bytesOf(RSA_get0_e(rsa)) };
}

// JWKs, as in KeyObject.cpp. The numbers are in the order of NUMBERS in keys.js.

static List keyNumbers(Bytes sealed, bool isPrivate)
{
    auto data = keyOf(sealed);
    auto& key = data->asymmetricKey;
    if (key.id() == EVP_PKEY_RSA) {
        auto* rsa = EVP_PKEY_get0_RSA(key.get());
        List numbers { bytesOf(RSA_get0_n(rsa)), bytesOf(RSA_get0_e(rsa)) };
        if (!isPrivate)
            return numbers;
        for (auto get : { RSA_get0_d, RSA_get0_p, RSA_get0_q, RSA_get0_dmp1, RSA_get0_dmq1, RSA_get0_iqmp })
            numbers.push_back(bytesOf(get(rsa)));
        return numbers;
    }
    if (key.id() == EVP_PKEY_EC) {
        auto* group = EC_KEY_get0_group(key);
        auto x = BignumPointer::New(), y = BignumPointer::New();
        RELEASE_ASSERT(EC_POINT_get_affine_coordinates(group, EC_KEY_get0_public_key(key), x.get(), y.get(), nullptr));
        size_t size = sizeOfCoordinate(group);
        List numbers { bytesOf(x.get(), size), bytesOf(y.get(), size) };
        if (isPrivate)
            numbers.push_back(bytesOf(EC_KEY_get0_private_key(key), size));
        return numbers;
    }
    List numbers { Buffer(key.rawPublicKey().span()) };
    if (isPrivate)
        numbers.push_back(Buffer(key.rawPrivateKey().span()));
    return numbers;
}

static BignumPointer numberOf(const Argument& given) { return BignumPointer(given.bytes.data(), given.bytes.size()); }

static EVPKeyPointer rsaKeyOf(Arguments numbers)
{
    ncrypto::RSAPointer rsa(RSA_new());
    ncrypto::Rsa view(rsa.get());
    auto at = [&](size_t n) { return numberOf(numbers[n]); };
    if (!view.setPublicKey(at(0), at(1)))
        return {};
    if (numbers.size() > 2 && !(view.setPrivateKey(at(2), at(4), at(3), at(5), at(6), at(7)) && view.checkPrimeProduct()))
        return {};
    return EVPKeyPointer::NewRSA(WTF::move(rsa));
}

static EVPKeyPointer ecKeyOf(StringView curve, Arguments numbers)
{
    auto ec = ncrypto::ECKeyPointer::NewByCurveName(ncrypto::Ec::GetCurveIdFromName(curve));
    if (!ec || !ec.setPublicKeyRaw(numberOf(numbers[0]), numberOf(numbers[1])))
        return {};
    if (numbers.size() > 2 && !(ec.setPrivateKey(numberOf(numbers[2])) && ec.checkKey()))
        return {};
    auto key = EVPKeyPointer::New();
    key.set(ec);
    return key;
}

static EVPKeyPointer octetKeyOf(StringView curve, Arguments numbers)
{
    int id = curve == "Ed25519"_s ? EVP_PKEY_ED25519 : EVP_PKEY_X25519;
    if (numbers.size() == 1)
        return EVPKeyPointer::NewRawPublic(id, borrow(numbers[0].bytes));
    auto key = EVPKeyPointer::NewRawPrivate(id, borrow(numbers[1].bytes));
    if (!key || !std::ranges::equal(key.rawPublicKey().span(), numbers[0].bytes))
        return {};
    return key;
}

// Takes whether the key is to be private, "kty", "crv" and the numbers. False if they are no key.
static Value keyOfNumbers(Arguments given)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto type = given[1].text, curve = given[2].text;
    auto numbers = given.subspan(3);
    EVPKeyPointer key;
    if (type == "RSA"_s)
        key = rsaKeyOf(numbers);
    else
        key = type == "EC"_s ? ecKeyOf(curve, numbers) : octetKeyOf(curve, numbers);
    return key ? describe(KeyObjectData::create(WTF::move(key)), given[0].as<bool>(), type != "RSA"_s) : Value(false);
}

static bool curveExists(StringView name)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    return !!ncrypto::ECGroupPointer::NewByCurveName(ncrypto::Ec::GetCurveIdFromName(name));
}

// Takes the curve, or the bits of the modulus and the exponent.
static Value keyGenerate(StringView type, Argument variant, uint32_t exponent)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto run = [&](auto job) {
        job.runTask(nullptr);
        return job.m_keyObj.data() ? describe(job.m_keyObj.data(), true, type != "rsa"_s) : cryptoFailure(job.err(), "key generation failed");
    };
    if (type == "rsa"_s)
        return run(RsaKeyPairJobCtx(RsaKeyVariant::RSA_SSA_PKCS1_v1_5, variant.as<uint32_t>(), exponent, {}));
    if (type == "ec"_s)
        return run(EcKeyPairJobCtx(ncrypto::Ec::GetCurveIdFromName(variant.text), OPENSSL_EC_NAMED_CURVE, {}));
    return run(NidKeyPairJobCtx(type == "ed25519"_s ? EVP_PKEY_ED25519 : EVP_PKEY_X25519, {}));
}

static uint64_t keyOffer(Bytes sealed, bool isPrivate)
{
    return offer([data = keyOf(sealed), isPrivate](JSC::JSGlobalObject* realm) -> JSC::JSValue {
        auto* global = defaultGlobalObject(realm);
        auto key = KeyObject::create(isPrivate ? CryptoKeyType::Private : CryptoKeyType::Public, data.copyRef());
        if (isPrivate)
            return JSPrivateKeyObject::create(global->vm(), global->m_JSPrivateKeyObjectClassStructure.get(global), global, WTF::move(key));
        return JSPublicKeyObject::create(global->vm(), global->m_JSPublicKeyObjectClassStructure.get(global), global, WTF::move(key));
    });
}

static uint64_t secretOffer(Bytes bytes)
{
    return offer([key = KeyObject::create(Buffer(bytes))](JSC::JSGlobalObject* realm) -> JSC::JSValue {
        auto* global = defaultGlobalObject(realm);
        return JSSecretKeyObject::create(global->vm(), global->m_JSSecretKeyObjectClassStructure.get(global), global, KeyObject(key));
    });
}

// Signatures. A padding or a length of the salt that is left out is NaN.

// crypto.sign() and crypto.verify(), as SignJobCtx::fromJS() prepares them.
static Value signatureOfData(bool verifies, Bytes sealed, double padding, double saltLength, bool isP1363, StringView digestName, Bytes data, Bytes signature)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto keyData = keyOf(sealed);
    auto& key = keyData->asymmetricKey;
    ncrypto::Digest digest;
    if (!digestName.isEmpty())
        digest = ncrypto::Digest::FromName(digestName);
    else if (key.isRsaVariant() || key.isSigVariant())
        digest = EVP_sha256();
    Buffer expected;
    if (verifies && isP1363 && key.isSigVariant())
        convertP1363ToDER(borrow(signature), key, expected);
    else
        expected.append(signature);
    SignJobCtx job(verifies ? SignJobCtx::Mode::Verify : SignJobCtx::Mode::Sign, keyData, Buffer(data), digest,
        optionalOf(padding), optionalOf(saltLength), isP1363 ? DSASigEnc::P1363 : DSASigEnc::DER, false, WTF::move(expected));
    job.runTask(nullptr);
    if (job.m_verifyResult)
        return *job.m_verifyResult;
    if (job.m_signResult)
        return Buffer(job.m_signResult->span());
    return cryptoFailure(job.m_opensslError, verifies ? "verify operation failed" : "sign operation failed");
}

// The end of a Sign or a Verify, as in JSSign.cpp and JSVerify.cpp. A string says that the signature is malformed.
static Value signatureOfDigest(bool verifies, Bytes sealed, double givenPadding, double saltLength, bool isP1363, unsigned kind, Bytes state, Bytes signature)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto keyData = keyOf(sealed);
    auto& key = keyData->asymmetricKey;
    if (!key.isRsaVariant() && !key.isSigVariant())
        return {};
    isP1363 &= key.isSigVariant();
    Buffer converted;
    if (verifies && isP1363) {
        if (!convertP1363ToDER(borrow(signature), key, converted))
            return String("Malformed signature"_s);
        signature = converted.mutableSpan();
    }

    RunningDigest running(kind, state);
    auto context = key.newCtx();
    if (!context || (verifies ? context.initForVerify() : context.initForSign()) <= 0 || !EVP_PKEY_CTX_set_signature_md(context.get(), running.context->digest))
        return {};
    int padding = optionalOf(givenPadding).value_or(RSA_PKCS1_PADDING);
    if (key.isRsaVariant() && !ncrypto::EVPKeyCtxPointer::setRsaPadding(context.get(), padding, optionalOf(saltLength).value_or(RSA_PSS_SALTLEN_AUTO)))
        return {};
    auto digest = running.finish();
    if (verifies)
        return context.verify(borrow(signature), borrow(digest.span()));

    Buffer made(key.size());
    ncrypto::Buffer<unsigned char> room { made.begin(), made.size() };
    if (!context.signInto(borrow(digest.span()), &room))
        return {};
    made.shrink(room.len);
    if (!isP1363)
        return made;
    converted.grow(2 * key.getBytesOfRS().value_or(0));
    if (!ncrypto::extractP1363(borrow(made.span()), converted.begin(), converted.size() / 2))
        return {};
    return converted;
}

// Without a state, it has ended.
static uint64_t signatureOffer(bool verifies, unsigned kind, Bytes state)
{
    ncrypto::EVPMDCtxPointer digest;
    if (!state.empty()) {
        digest = ncrypto::EVPMDCtxPointer::New();
        EVP_MD_CTX_copy_ex(digest.get(), RunningDigest(kind, state).context.get());
    }
    return offer([verifies, digest = WTF::move(digest)](JSC::JSGlobalObject* realm) mutable {
        auto* global = defaultGlobalObject(realm);
        auto withDigest = [&](auto* handle) -> JSC::JSValue {
            handle->m_mdCtx = WTF::move(digest);
            return handle;
        };
        if (verifies)
            return withDigest(JSVerify::create(global->vm(), global->m_JSVerifyClassStructure.get(global), global));
        return withDigest(JSSign::create(global->vm(), global->m_JSSignClassStructure.get(global)));
    });
}

// Encryption with RSA, as in JSCipher.cpp. The operations are in the order of rsa.js.
static Value rsaTransform(unsigned operation, Bytes sealed, int padding, StringView digest, StringView maskDigest, Bytes label, Bytes data)
{
    using ncrypto::Cipher;
    static constexpr std::array operations { Cipher::encrypt, Cipher::decrypt, Cipher::sign, Cipher::recover };
    ncrypto::ClearErrorOnReturn clearErrors;
    auto named = [](StringView name) { return name.isEmpty() ? ncrypto::Digest() : ncrypto::Digest::FromName(name); };
    Cipher::CipherParams parameters { padding, named(digest), named(maskDigest), { label.data(), label.size() } };
    auto result = operations.at(operation)(keyOf(sealed)->asymmetricKey, parameters, { data.data(), data.size() });
    return result ? Value(Buffer(result.span())) : cryptoFailure(ERR_get_error());
}

// Agreeing on a secret

static Value keysAgree(Bytes privateKey, Bytes publicKey)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto secret = ncrypto::DHPointer::stateless(keyOf(privateKey)->asymmetricKey, keyOf(publicKey)->asymmetricKey);
    return secret ? Value(Crypto::asSecret(Buffer(secret.span()))) : Value();
}

static ncrypto::ECGroupPointer curveNamed(const std::string& name) { return ncrypto::ECGroupPointer::NewByCurveName(OBJ_sn2nid(name.c_str())); }

static Value bytesOf(const EC_GROUP* group, const EC_POINT* point, point_conversion_form_t form)
{
    Buffer bytes(EC_POINT_point2oct(group, point, form, nullptr, 0, nullptr));
    if (bytes.isEmpty() || !EC_POINT_point2oct(group, point, form, bytes.begin(), bytes.size(), nullptr))
        return {};
    return bytes;
}

// The private key with this number.
static Value ecdhKeyOf(std::string curve, Argument number)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto ec = ncrypto::ECKeyPointer::NewByCurveName(OBJ_sn2nid(curve.c_str()));
    auto scalar = numberOf(number);
    if (!ec || !scalar || !isKeyValidForCurve(ec.getGroup(), scalar) || !ec.setPrivateKey(scalar))
        return {};
    auto point = ncrypto::ECPointPointer::New(ec.getGroup());
    auto key = EVPKeyPointer::New();
    if (!point.mul(ec.getGroup(), scalar.get()) || !ec.setPublicKey(point) || !key.set(ec))
        return {};
    return describe(KeyObjectData::create(WTF::move(key)), true);
}

static Value ecdhNumber(Bytes sealed)
{
    auto key = keyOf(sealed);
    return Crypto::asSecret(bytesOf(EC_KEY_get0_private_key(key->asymmetricKey)));
}

static Value ecdhPoint(Bytes sealed, point_conversion_form_t form)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto key = keyOf(sealed);
    return bytesOf(EC_KEY_get0_group(key->asymmetricKey), EC_KEY_get0_public_key(key->asymmetricKey), form);
}

static Value ecdhConvertPoint(std::string curve, Bytes bytes, point_conversion_form_t form)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto group = curveNamed(curve);
    auto point = ncrypto::ECPointPointer::New(group);
    return point && point.setFromBuffer(borrow(bytes), group) ? bytesOf(group, point, form) : Value();
}

// False if the other side's bytes are no point.
static Value ecdhSecret(Bytes sealed, Bytes bytes)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto key = keyOf(sealed);
    auto* group = EC_KEY_get0_group(key->asymmetricKey);
    auto point = ncrypto::ECPointPointer::New(group);
    if (!point || !point.setFromBuffer(borrow(bytes), group))
        return false;
    Buffer secret(sizeOfCoordinate(group));
    if (ECDH_compute_key(secret.begin(), secret.size(), point, key->asymmetricKey, nullptr) != static_cast<int>(secret.size()))
        return {};
    return Crypto::asSecret(WTF::move(secret));
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(keyParse), STATIC_NATIVE(keyWrite), STATIC_NATIVE(keysAreEqual),
        STATIC_NATIVE(keyDetails), STATIC_NATIVE(keyNumbers), STATIC_NATIVE(keyOfNumbers), STATIC_NATIVE(curveExists), STATIC_NATIVE(keyGenerate), STATIC_NATIVE(keyOffer), STATIC_NATIVE(secretOffer),
        STATIC_NATIVE(signatureOfData), STATIC_NATIVE(signatureOfDigest), STATIC_NATIVE(signatureOffer), STATIC_NATIVE(rsaTransform),
        STATIC_NATIVE(keysAgree), STATIC_NATIVE(ecdhKeyOf), STATIC_NATIVE(ecdhNumber), STATIC_NATIVE(ecdhPoint), STATIC_NATIVE(ecdhConvertPoint), STATIC_NATIVE(ecdhSecret) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::KeyObjects

#endif
