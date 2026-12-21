// crypto.subtle, by WebCore's own algorithms. What SubtleCrypto.cpp checks before it calls them is in runtime/system/subtle.js.
// Each function is done when it returns, and all but the last may run on any thread.
// A failure is a string, as "DataError:Invalid keyData". Undefined leaves the call to the engine.
#include "SealedKeys.h"

#ifdef HAS_STATIC_TIER

#include "CryptoAlgorithm.h"
#include "CryptoAlgorithmAeadParams.h"
#include "CryptoAlgorithmAesCbcCfbParams.h"
#include "CryptoAlgorithmAesCtrParams.h"
#include "CryptoAlgorithmAesGcmParams.h"
#include "CryptoAlgorithmAesKeyParams.h"
#include "CryptoAlgorithmEcKeyParams.h"
#include "CryptoAlgorithmEcdhKeyDeriveParams.h"
#include "CryptoAlgorithmEcdsaParams.h"
#include "CryptoAlgorithmHkdfParams.h"
#include "CryptoAlgorithmHmacKeyParams.h"
#include "CryptoAlgorithmMlDsaParams.h"
#include "CryptoAlgorithmPbkdf2Params.h"
#include "CryptoAlgorithmRegistry.h"
#include "CryptoAlgorithmRsaHashedImportParams.h"
#include "CryptoAlgorithmRsaHashedKeyGenParams.h"
#include "CryptoAlgorithmRsaOaepParams.h"
#include "CryptoAlgorithmRsaPssParams.h"
#include "CryptoAlgorithmX25519Params.h"
#include "CryptoKeyEC.h"
#include "CryptoKeyHMAC.h"
#include "CryptoKeyOKP.h"
#include "JSCryptoKey.h"
#include "OpenSSLUtilities.h"
#include "ZigGlobalObject.h"
#include "ncrypto.h"
#include <wtf/text/StringToIntegerConversion.h>

namespace Bun::StaticTier::Natives::WebCrypto {

using namespace WebCore;
using AlgorithmID = CryptoAlgorithmIdentifier;

static CryptoAlgorithmRegistry& registry() { return CryptoAlgorithmRegistry::singleton(); }

static AlgorithmID identifierOf(StringView name)
{
    auto identifier = registry().identifier(name.toStringWithoutCopying());
    RELEASE_ASSERT(identifier);
    return *identifier;
}

// The algorithms only pass it on to the queue, and an immediate one ignores it. It has room since a compiler may read ahead through a reference.
static ScriptExecutionContext& noContext()
{
    alignas(ScriptExecutionContext) static constexpr uint8_t room[sizeof(ScriptExecutionContext)] {};
    return *reinterpret_cast<ScriptExecutionContext*>(const_cast<uint8_t*>(room));
}

// Parameters

// The name of the dictionary and that of the algorithm, then the members in the order of DICTIONARIES in algorithms.js.
static constexpr size_t parameterCount = 5;

static RefPtr<CryptoKey> keyOf(Bytes sealed);

static BufferSource::VariantType sourceOf(const Argument& member)
{
    return RefPtr<JSC::ArrayBuffer> { JSC::ArrayBuffer::create(member.bytes) };
}

template<typename T> static std::optional<T> optionalOf(const Argument& member)
{
    return member.number < 0 ? std::nullopt : std::optional(member.as<T>());
}

// No member may start as a JSC::Strong. With assertions, even an empty one initializes JSC.
static std::unique_ptr<CryptoAlgorithmParameters> dictionaryOf(StringView name, const Argument& first, const Argument& second, const Argument& third)
{
    auto withTag = [&](auto result) {
        result->additionalData = sourceOf(first);
        result->iv = sourceOf(second);
        result->tagLength = optionalOf<uint8_t>(third);
        return result;
    };
    auto withHash = [&](auto result) {
        result->hashIdentifier = identifierOf(first.text);
        return result;
    };
    auto withPeer = [&](auto result) {
        result->publicKey = keyOf(first.bytes);
        return result;
    };
    if (name == "None"_s)
        return makeUnique<CryptoAlgorithmParameters>();
    if (name == "Aead"_s)
        return withTag(makeUnique<CryptoAlgorithmAeadParams>());
    if (name == "AesGcm"_s)
        return withTag(makeUnique<CryptoAlgorithmAesGcmParams>());
    if (name == "Ecdsa"_s)
        return withHash(makeUnique<CryptoAlgorithmEcdsaParams>());
    if (name == "RsaHashedImport"_s)
        return withHash(makeUnique<CryptoAlgorithmRsaHashedImportParams>());
    if (name == "EcdhKeyDerive"_s)
        return withPeer(makeUnique<CryptoAlgorithmEcdhKeyDeriveParams>());
    if (name == "X25519"_s)
        return withPeer(makeUnique<CryptoAlgorithmX25519Params>());
    if (name == "HmacKey"_s) {
        auto result = withHash(makeUnique<CryptoAlgorithmHmacKeyParams>());
        result->length = optionalOf<size_t>(second);
        return result;
    }
    if (name == "Hkdf"_s) {
        auto result = withHash(makeUnique<CryptoAlgorithmHkdfParams>());
        result->info = sourceOf(second);
        result->salt = sourceOf(third);
        return result;
    }
    if (name == "Pbkdf2"_s) {
        auto result = withHash(makeUnique<CryptoAlgorithmPbkdf2Params>());
        result->iterations = second.as<uint32_t>();
        result->salt = sourceOf(third);
        return result;
    }
    if (name == "AesCbcCfb"_s) {
        auto result = makeUnique<CryptoAlgorithmAesCbcCfbParams>();
        result->iv = sourceOf(first);
        return result;
    }
    if (name == "AesCtr"_s) {
        auto result = makeUnique<CryptoAlgorithmAesCtrParams>();
        result->counter = sourceOf(first);
        result->length = second.as<size_t>();
        return result;
    }
    if (name == "AesKey"_s) {
        auto result = makeUnique<CryptoAlgorithmAesKeyParams>();
        result->length = first.as<unsigned short>();
        return result;
    }
    if (name == "EcKey"_s) {
        auto result = makeUnique<CryptoAlgorithmEcKeyParams>();
        result->namedCurve = first.text.toString();
        return result;
    }
    if (name == "MlDsa"_s) {
        auto result = makeUnique<CryptoAlgorithmMlDsaParams>();
        result->context = sourceOf(first);
        return result;
    }
    if (name == "RsaOaep"_s) {
        auto result = makeUnique<CryptoAlgorithmRsaOaepParams>();
        result->label = sourceOf(first);
        return result;
    }
    if (name == "RsaPss"_s) {
        auto result = makeUnique<CryptoAlgorithmRsaPssParams>();
        result->saltLength = first.as<size_t>();
        return result;
    }
    RELEASE_ASSERT(name == "RsaHashedKeyGen"_s);
    auto result = makeUnique<CryptoAlgorithmRsaHashedKeyGenParams>();
    result->modulusLength = first.as<size_t>();
    result->publicExponent = JSC::Uint8Array::create(second.bytes.data(), second.bytes.size());
    result->hashIdentifier = identifierOf(third.text);
    return result;
}

// They are the last arguments.
static std::unique_ptr<CryptoAlgorithmParameters> parametersOf(Arguments all)
{
    auto given = all.last(parameterCount);
    auto result = dictionaryOf(given[0].text, given[2], given[3], given[4]);
    result->name = given[1].text.toString();
    result->identifier = identifierOf(given[1].text);
    return result;
}

// Results

static Value failure(ExceptionCode code, const String& message)
{
    switch (code) {
#define X(name)               \
    case ExceptionCode::name: \
        return makeString(#name ":"_s, message);
        X(DataError)
        X(InvalidAccessError)
        X(NotSupportedError)
        X(OperationError)
        X(SyntaxError)
#undef X
    default:
        return {};
    }
}

static CryptoAlgorithm::ExceptionCallback failInto(Value& result)
{
    return [&](ExceptionCode code, const String& message) { result = failure(code, message); };
}

static CryptoAlgorithm::VectorCallback bytesInto(Value& result)
{
    return [&](const Buffer& bytes) { result = bytes; };
}

// Keys

// What it takes to import the key again.
struct Facts {
    CryptoKeyUsageBitmap usages;
    AlgorithmID algorithm;
    CryptoKeyFormat format;
    bool isExtractable;
    // The name of the hash or of the curve.
    char variant[9];
};

// The one that has all of the key.
static CryptoKeyFormat formatFor(const CryptoKey& key)
{
    if (key.type() != CryptoKeyType::Secret)
        return key.type() == CryptoKeyType::Public ? CryptoKeyFormat::Spki : CryptoKeyFormat::Pkcs8;
    auto algorithm = key.algorithmIdentifier();
    return algorithm == AlgorithmID::HKDF || algorithm == AlgorithmID::PBKDF2 ? CryptoKeyFormat::Raw : CryptoKeyFormat::RawSecret;
}

static ASCIILiteral dictionaryFor(const Facts& facts)
{
    if (!facts.variant[0])
        return "None"_s;
    if (facts.algorithm == AlgorithmID::HMAC)
        return "HmacKey"_s;
    return facts.algorithm == AlgorithmID::ECDSA || facts.algorithm == AlgorithmID::ECDH ? "EcKey"_s : "RsaHashedImport"_s;
}

static JsonWebKey webKeyOf(StringView text);

static RefPtr<CryptoKey> parse(Buffer material, const Facts& facts)
{
    auto data = facts.format == CryptoKeyFormat::Jwk ? KeyData(webKeyOf(byteCast<Latin1Character>(material.span()))) : KeyData(WTF::move(material));
    Argument variant, absent;
    variant.text = StringView::fromLatin1(facts.variant);
    absent.number = -1;
    auto parameters = dictionaryOf(dictionaryFor(facts), variant, absent, absent);
    parameters->identifier = facts.algorithm;
    RefPtr<CryptoKey> result;
    registry().create(facts.algorithm)->importKey(facts.format, WTF::move(data), *parameters, facts.isExtractable, facts.usages, [&](CryptoKey& key) { result = &key; }, [](auto, auto&) {});
    return result;
}

static RefPtr<CryptoKey> keyOf(Bytes sealed)
{
    if (auto key = SealedKeys::Parsed<CryptoKey>::find(sealed))
        return key;
    auto [material, facts] = SealedKeys::unseal<Facts>(sealed);
    auto key = parse(WTF::move(material), facts);
    RELEASE_ASSERT(key);
    if (key->type() != CryptoKeyType::Secret)
        SealedKeys::Parsed<CryptoKey>::add(sealed, key);
    return key;
}

static String variantOf(const CryptoKey& key)
{
    auto nameIn = [](const auto& algorithm) -> String {
        if constexpr (requires { algorithm.hash; })
            return algorithm.hash.name;
        else if constexpr (requires { algorithm.namedCurve; })
            return algorithm.namedCurve;
        else
            return emptyString();
    };
    return std::visit(nameIn, key.algorithm());
}

static Facts factsOf(const CryptoKey& key, CryptoKeyFormat format)
{
    Facts facts { key.usagesBitmap(), key.algorithmIdentifier(), format, key.extractable(), {} };
    auto variant = variantOf(key);
    RELEASE_ASSERT(variant.length() < sizeof facts.variant);
    for (unsigned n = 0; n < variant.length(); n++)
        facts.variant[n] = variant[n];
    return facts;
}

// In the format for it. Empty if it cannot be exported.
static Buffer materialOf(CryptoKey& key)
{
    // Unlike an export, this keeps the form of a private key's point, or its absence. KeyObject.from shows that.
    if (auto* ec = dynamicDowncast<CryptoKeyEC>(key))
        return marshalEVPKey(ec->platformKey(), key.type() == CryptoKeyType::Public).value_or(Buffer());
    Buffer material;
    auto take = [&](CryptoKeyFormat, KeyData&& data) { material = std::get<Buffer>(WTF::move(data)); };
    registry().create(key.algorithmIdentifier())->exportKey(formatFor(key), key, WTF::move(take), [](auto, auto&) {});
    return material;
}

// The sealed key, its type, whether it is extractable, and its usages. An import of the material must give the same key.
static Value describe(CryptoKey& key, CryptoKeyFormat format, std::span<const uint8_t> material)
{
    // Each of its forms has to fit a static Buffer or string.
    if (material.size() > 1 << 28)
        return {};
    auto facts = factsOf(key, format);
    ASSERT(parse(Buffer(material), facts));
    auto sealed = SealedKeys::seal(material, facts);
    if (key.type() != CryptoKeyType::Secret)
        SealedKeys::Parsed<CryptoKey>::add(sealed.span(), &key);
    return List { WTF::move(sealed), std::to_underlying(key.type()), facts.isExtractable, facts.usages };
}

// Undefined for one that Bun would not read back. There is no doubt about a point that it has just made, and that would take long.
static Value describeExport(CryptoKey& key, bool isGenerated)
{
    auto material = materialOf(key);
    auto format = formatFor(key);
    bool isRead = isGenerated && (is<CryptoKeyEC>(key) || is<CryptoKeyOKP>(key)) ? !material.isEmpty() : !!parse(material, factsOf(key, format));
    auto result = isRead ? describe(key, format, material.span()) : Value();
    OPENSSL_cleanse(material.begin(), material.size());
    return result;
}

// The names and the values of what "algorithm" has besides its name.
static List subtleAlgorithm(Bytes sealed)
{
    auto list = [](const auto& algorithm) {
        List members;
        auto add = [&](ASCIILiteral name, Value value) { members.push_back(List { String(name), WTF::move(value) }); };
        if constexpr (requires { algorithm.modulusLength; }) {
            add("modulusLength"_s, algorithm.modulusLength);
            add("publicExponent"_s, Buffer(algorithm.publicExponent->span()));
        }
        if constexpr (requires { algorithm.hash; })
            add("hash"_s, algorithm.hash.name);
        if constexpr (requires { algorithm.length; })
            add("length"_s, algorithm.length);
        if constexpr (requires { algorithm.namedCurve; })
            add("namedCurve"_s, algorithm.namedCurve);
        return members;
    };
    return std::visit(list, keyOf(sealed)->algorithm());
}

// Takes whether it is extractable, and its usages. Returns a list of the secret key, or of the private and the public one.
static Value subtleGenerate(Arguments given)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto parameters = parametersOf(given);
    Value result;
    auto take = [&](KeyOrKeyPair&& made) {
        List keys;
        if (auto* pair = std::get_if<CryptoKeyPair>(&made)) {
            keys.push_back(describeExport(*pair->privateKey, true));
            keys.push_back(describeExport(*pair->publicKey, true));
        } else
            keys.push_back(describeExport(*std::get<RefPtr<CryptoKey>>(made), true));
        result = WTF::move(keys);
    };
    registry().create(parameters->identifier)->generateKey(*parameters, given[0].as<bool>(), given[1].as<int>(), WTF::move(take), failInto(result), noContext());
    return result;
}

static constexpr std::pair<ASCIILiteral, String JsonWebKey::*> webKeyStrings[] = {
#define X(name) { #name ""_s, &JsonWebKey::name }
    X(alg), X(crv), X(d), X(dp), X(dq), X(e), X(k), X(kty), X(n), X(p), X(priv), X(pub), X(q), X(qi), X(use), X(x), X(y)
#undef X
};

// Each member starts with "name=number:". The number is the length of a string that follows, or else the bits of "ext" or "key_ops".
static JsonWebKey webKeyOf(StringView text)
{
    auto take = [&](unsigned length, unsigned gap) {
        auto taken = text.left(length);
        text = text.substring(taken.length() + gap);
        return taken;
    };
    JsonWebKey key {};
    while (!text.isEmpty()) {
        auto name = take(text.find('='), 1);
        unsigned number = parseInteger<unsigned>(take(text.find(':'), 1)).value_or(0);
        if (name == "ext"_s)
            key.ext = !!number;
        else if (name == "key_ops"_s) {
            key.usages = number;
            key.key_ops.emplace();
            for (unsigned rest = number; rest; rest &= rest - 1)
                key.key_ops->append(static_cast<CryptoKeyUsage>(std::countr_zero(rest)));
        }
        for (auto [known, member] : webKeyStrings) {
            if (name.length() == known.length() && name == known)
                key.*member = number ? take(number, 0).toString() : emptyString();
        }
    }
    return key;
}

// Names and values, in no order. Its "key_ops" are a list of positions in the bitmap.
static Value membersOf(const JsonWebKey& key)
{
    if (key.oth)
        return {};
    List members;
    for (auto [name, member] : webKeyStrings) {
        if (!(key.*member).isNull())
            members.push_back(List { String(name), key.*member });
    }
    if (key.ext)
        members.push_back(List { String("ext"_s), *key.ext });
    if (key.key_ops) {
        List usages;
        for (auto usage : *key.key_ops)
            usages.push_back(std::to_underlying(usage));
        members.push_back(List { String("key_ops"_s), WTF::move(usages) });
    }
    return members;
}

// Takes a CryptoKeyFormat, the bytes or the text of a JWK, whether it is extractable, and its usages.
static Value subtleImport(Arguments given)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto parameters = parametersOf(given);
    auto format = given[0].as<CryptoKeyFormat>();
    auto data = format == CryptoKeyFormat::Jwk ? KeyData(webKeyOf(given[1].text)) : KeyData(Buffer(given[1].bytes));
    Value result;
    auto take = [&](CryptoKey& key) {
        // To keep the input is faster than an export. But a long one may be mostly ignored, and each use parses a secret key.
        bool isText = format == CryptoKeyFormat::Jwk;
        std::span<const uint8_t> input = given[1].bytes;
        if (isText && given[1].text.is8Bit())
            input = byteCast<uint8_t>(given[1].text.span8());
        if (auto* hmac = dynamicDowncast<CryptoKeyHMAC>(key))
            result = describe(key, CryptoKeyFormat::Raw, hmac->key().span());
        else if (key.type() == CryptoKeyType::Secret ? isText : input.empty() || input.size() > 2048)
            result = describeExport(key, false);
        else
            result = describe(key, format, input);
    };
    registry().create(parameters->identifier)->importKey(format, WTF::move(data), *parameters, given[2].as<bool>(), given[3].as<int>(), WTF::move(take), failInto(result));
    return result;
}

static Value subtleExport(CryptoKeyFormat format, Bytes sealed)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto key = keyOf(sealed);
    RELEASE_ASSERT(key->extractable());
    Value result;
    auto take = [&](CryptoKeyFormat, KeyData&& data) {
        auto* webKey = std::get_if<JsonWebKey>(&data);
        result = webKey ? membersOf(*webKey) : Value(std::get<Buffer>(WTF::move(data)));
    };
    registry().create(key->algorithmIdentifier())->exportKey(format, *key, WTF::move(take), failInto(result));
    return result;
}

// The bytes of a secret key, or else its PKCS #8 or SPKI.
// Undefined for one that Bun would not read back, as it may make of a JWK whose numbers do not fit together.
static Value subtleContents(Bytes sealed)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto key = keyOf(sealed);
    RELEASE_ASSERT(key->extractable());
    auto material = materialOf(*key);
    return parse(material, factsOf(*key, formatFor(*key))) ? Value(WTF::move(material)) : Value();
}

// In bits, or -1 if the algorithm takes any.
static Value subtleKeyLength(Arguments given)
{
    auto parameters = parametersOf(given);
    auto length = registry().create(parameters->identifier)->getKeyLength(*parameters);
    if (length.hasException())
        return {};
    return length.returnValue() ? Value(*length.returnValue()) : Value(-1);
}

// Large data on its way to a thread. An algorithm needs to own it, so a copy in the heap would be a second one.
static Lock keptLock;
static HashMap<uint64_t, Buffer>& keptData()
{
    static NeverDestroyed<HashMap<uint64_t, Buffer>> table;
    return table;
}

// One call of "subtleUse" must get the result in place of the data.
static uint64_t subtleKeep(Bytes data)
{
    static uint64_t count;
    Buffer copy(data);
    Locker locker { keptLock };
    keptData().add(++count, WTF::move(copy));
    return count;
}

static Buffer dataOf(const Argument& given)
{
    if (!given.number)
        return Buffer(given.bytes);
    Locker locker { keptLock };
    auto data = keptData().take(given.as<uint64_t>());
    RELEASE_ASSERT(!data.isEmpty());
    return data;
}

// Takes the name of an operation, the key, the data or the number of bits, and the signature to verify.
static Value subtleUse(Arguments given)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto parameters = parametersOf(given);
    auto operation = given[0].text;
    auto key = keyOf(given[1].bytes).releaseNonNull();
    RELEASE_ASSERT(key->algorithmIdentifier() == parameters->identifier);
    auto algorithm = registry().create(parameters->identifier);
    auto queue = PhonyWorkQueue::createImmediate();
    auto data = operation == "deriveBits"_s ? Buffer() : dataOf(given[2]);
    Value result;
    if (operation == "verify"_s)
        algorithm->verify(*parameters, WTF::move(key), Buffer(given[3].bytes), WTF::move(data), [&](bool isValid) { result = isValid; }, failInto(result), noContext(), queue);
    else if (operation == "sign"_s)
        algorithm->sign(*parameters, WTF::move(key), WTF::move(data), bytesInto(result), failInto(result), noContext(), queue);
    else if (operation == "encrypt"_s)
        algorithm->encrypt(*parameters, WTF::move(key), WTF::move(data), bytesInto(result), failInto(result), noContext(), queue);
    else if (operation == "decrypt"_s)
        algorithm->decrypt(*parameters, WTF::move(key), WTF::move(data), bytesInto(result), failInto(result), noContext(), queue);
    else if (operation == "deriveBits"_s)
        algorithm->deriveBits(*parameters, WTF::move(key), optionalOf<size_t>(given[2]), bytesInto(result), failInto(result), noContext(), queue);
    else if (operation == "wrapKey"_s)
        algorithm->wrapKey(WTF::move(key), WTF::move(data), bytesInto(result), failInto(result));
    else if (operation == "unwrapKey"_s)
        algorithm->unwrapKey(WTF::move(key), WTF::move(data), bytesInto(result), failInto(result));
    // It may be too late for the engine.
    return result.held.index() ? WTF::move(result) : failure(ExceptionCode::OperationError, {});
}

static uint64_t subtleOffer(Bytes sealed)
{
    return offer([key = keyOf(sealed)](JSC::JSGlobalObject* realm) { return toJS(realm, defaultGlobalObject(realm), *key); });
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(subtleAlgorithm), STATIC_NATIVE(subtleGenerate), STATIC_NATIVE(subtleImport),
        STATIC_NATIVE(subtleExport), STATIC_NATIVE(subtleContents), STATIC_NATIVE(subtleKeyLength), STATIC_NATIVE(subtleKeep), STATIC_NATIVE(subtleUse), STATIC_NATIVE(subtleOffer) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::WebCrypto

#endif
