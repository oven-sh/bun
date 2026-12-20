// Digests, ciphers, key derivation and passwords. Undefined leaves the call to the engine.
#include "StaticCrypto.h"

#ifdef HAS_STATIC_TIER

#include "CryptoUtil.h"
#include "JSCipher.h"
#include "UpdateWithUTF8.h"
#include "ZigGlobalObject.h"
#include <openssl/hmac.h>
#include <openssl/rand.h>

namespace Bun::StaticTier::Natives::Crypto {

Value cryptoFailure(uint32_t error, const char* message)
{
    auto details = describeCryptoError(error, message);
    ERR_clear_error();
    auto text = [](const String& x) { return x.isNull() ? emptyString() : x; };
    return List { details.message, List(details.stack.begin(), details.stack.end()), text(details.library), text(details.function), text(details.reason), text(details.code) };
}

static Buffer bytesCopy(Bytes bytes) { return Buffer(bytes); }

static Value callNumbered(Arguments given) { return call(given[0].as<unsigned>(), given.subspan(1)); }

// It takes the same time wherever they differ.
static Value secretsAreEqual(Bytes first, Bytes second)
{
    if (first.size() != second.size())
        return {};
    return !CRYPTO_memcmp(first.data(), second.data(), first.size());
}

static Buffer randomBytes(size_t size)
{
    Buffer bytes(size);
    RAND_bytes(bytes.begin(), size);
    return bytes;
}

// Digests. JavaScript has their state, which is free of pointers so that a build may make it. That of an HMAC is two in a row.

static constexpr const EVP_MD* (*digests[])() = { EVP_md5, EVP_sha1, EVP_sha224, EVP_sha256, EVP_sha384, EVP_sha512, EVP_md4, EVP_ripemd160,
    EVP_sha512_224, EVP_sha512_256, EVP_sha3_224, EVP_sha3_256, EVP_sha3_384, EVP_sha3_512, EVP_blake2b256, EVP_blake2b512 };
static constexpr size_t stateSize = sizeof(EVP_MD_CTX::md_data);

static const EVP_MD* digestAt(unsigned kind)
{
    RELEASE_ASSERT(kind < std::size(digests));
    return digests[kind]();
}

static Value kindOf(const EVP_MD* digest)
{
    for (unsigned kind = 0; kind < std::size(digests); kind++) {
        if (digestAt(kind) == digest)
            return kind;
    }
    return {};
}

static Value digestNamed(StringView name) { return kindOf(ncrypto::getDigestByName(name)); }

static size_t digestSize(unsigned kind) { return EVP_MD_size(digestAt(kind)); }

RunningDigest::RunningDigest(unsigned kind)
{
    // A digest only sets what it uses, and a build puts the whole state into the executable.
    memset(context->md_data, 0, stateSize);
    EVP_DigestInit_ex(context.get(), digestAt(kind), nullptr);
}

RunningDigest::RunningDigest(unsigned kind, Bytes state)
{
    RELEASE_ASSERT(state.size() >= stateSize);
    context->digest = digestAt(kind);
    memcpy(context->md_data, state.data(), stateSize);
}

bool RunningDigest::update(std::span<const uint8_t> bytes)
{
    return bytes.empty() || EVP_DigestUpdate(context.get(), bytes.data(), bytes.size());
}

Buffer RunningDigest::finish()
{
    Buffer result(EVP_MD_CTX_size(context.get()));
    EVP_DigestFinal_ex(context.get(), result.begin(), nullptr);
    return result;
}

static void add(RunningDigest& digest, const Argument& data)
{
    if (data.text.isNull())
        digest.update(data.bytes);
    else
        updateWithUTF8(digest, data.text);
}

static Buffer digestStart(unsigned kind) { return Buffer(std::span(RunningDigest(kind).context->md_data)); }

static Buffer digestStartWithKey(unsigned kind, Bytes key)
{
    bssl::ScopedHMAC_CTX hmac;
    memset(hmac->i_ctx.md_data, 0, stateSize);
    memset(hmac->o_ctx.md_data, 0, stateSize);
    RELEASE_ASSERT(HMAC_Init_ex(hmac.get(), key.data(), key.size(), digestAt(kind), nullptr));
    Buffer state(2 * stateSize);
    memcpy(state.begin(), hmac->i_ctx.md_data, stateSize);
    memcpy(state.begin() + stateSize, hmac->o_ctx.md_data, stateSize);
    return state;
}

static void digestAdd(unsigned kind, Bytes state, Argument data)
{
    RunningDigest digest(kind, state);
    add(digest, data);
    memcpy(state.data(), digest.context->md_data, stateSize);
}

// This wipes the state of an HMAC, and leaves any other as it is.
static Buffer digestEnd(unsigned kind, Bytes state)
{
    auto inner = RunningDigest(kind, state).finish();
    if (state.size() < 2 * stateSize)
        return inner;
    RunningDigest outer(kind, state.subspan(stateSize));
    OPENSSL_cleanse(state.data(), state.size());
    outer.update(inner.span());
    return outer.finish();
}

static Buffer digestOf(unsigned kind, Argument data)
{
    RunningDigest digest(kind);
    add(digest, data);
    return digest.finish();
}

// Ciphers, as in JSCipherConstructor.cpp and JSCipherPrototype.cpp. The engine has CCM, OCB and key wrapping.

struct RunningCipher {
    ncrypto::CipherCtxPointer context;
    bool isDecipher;
    // Only if it authenticates.
    std::optional<uint32_t> tagLength;
    bool hasTag { false };
};
using Ciphers = Handles<RunningCipher>;

// Its number, or which of "iv" and "key" has a wrong length.
static Value cipherStart(bool isDecipher, StringView name, Bytes key, Bytes iv, uint32_t tagLength)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto cipher = ncrypto::Cipher::FromName(name);
    if (!cipher || cipher.isCcmMode() || cipher.isOcbMode() || cipher.isWrapMode() || std::max(key.size(), iv.size()) > INT_MAX)
        return {};
    bool authenticates = cipher.isSupportedAuthenticatedMode();
    size_t longestIV = cipher.isGcmMode() ? 128 : cipher.getIvLength();
    if (authenticates ? iv.size() > longestIV : iv.size() != longestIV)
        return String("iv"_s);
    auto context = ncrypto::CipherCtxPointer::New();
    if (!context.init(cipher, !isDecipher))
        return {};
    if (authenticates && !context.setIvLength(iv.size()))
        return String("iv"_s);
    if (authenticates && !(cipher.isGcmMode() ? ncrypto::Cipher::IsValidGCMTagLength(tagLength) : context.setAeadTagLength(tagLength)))
        return {};
    if (!context.setKeyLength(key.size()))
        return String("key"_s);
    if (!context.init(ncrypto::Cipher(), !isDecipher, key.data(), iv.data()))
        return {};
    return Ciphers::add(std::make_unique<RunningCipher>(WTF::move(context), isDecipher, authenticates ? std::optional(tagLength) : std::nullopt));
}

static void cipherRelease(uint64_t id) { Ciphers::remove(id); }

static Value cipherAdd(uint64_t id, Bytes data)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto* cipher = Ciphers::get(id);
    Buffer out;
    size_t written = 0;
    // The result has to fit a static Buffer.
    if (!cipher || data.size() > (1 << 29) - EVP_MAX_BLOCK_LENGTH || !out.tryGrow(EVP_CIPHER_CTX_max_next_update(cipher->context, data.size())))
        return {};
    if (!EVP_CipherUpdate_ex(cipher->context, out.begin(), &written, out.size(), data.data(), data.size()))
        return {};
    out.shrink(written);
    return out;
}

// The last bytes and the tag. The cipher is gone then.
static Value cipherEnd(uint64_t id)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto [context, isDecipher, tagLength, hasTag] = WTF::move(*Ciphers::get(id));
    Ciphers::remove(id);
    auto failure = [&] { return cryptoFailure(ERR_peek_error(), tagLength ? "Unsupported state or unable to authenticate data" : "Unsupported state"); };
    Buffer out(EVP_MAX_BLOCK_LENGTH);
    size_t written = 0;
    if ((isDecipher && tagLength && !hasTag) || !EVP_CipherFinal_ex2(context, out.begin(), &written, out.size()))
        return failure();
    out.shrink(written);
    if (isDecipher || !tagLength)
        return List { WTF::move(out), {} };
    Buffer tag(*tagLength);
    if (!context.getAeadTag(tag.size(), tag.begin()))
        return failure();
    return List { WTF::move(out), WTF::move(tag) };
}

static bool cipherSetPadding(uint64_t id, bool pads)
{
    auto* cipher = Ciphers::get(id);
    // The engine sees to a block that is held back for its padding.
    return cipher && !cipher->context.get()->final_used && cipher->context.setPadding(pads);
}

// Whether it has the right length.
static Value cipherSetTag(uint64_t id, Bytes tag)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto* cipher = Ciphers::get(id);
    if (!cipher || !cipher->isDecipher || !cipher->tagLength || cipher->hasTag)
        return {};
    if (tag.size() != *cipher->tagLength)
        return false;
    if (!cipher->context.setAeadTag({ byteCast<char>(tag.data()), tag.size() }))
        return {};
    cipher->hasTag = true;
    return true;
}

static bool cipherAddAssociated(uint64_t id, Bytes data)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto* cipher = Ciphers::get(id);
    int written;
    return cipher && cipher->tagLength && data.size() <= INT_MAX && cipher->context.update({ data.data(), data.size() }, nullptr, &written);
}

static uint64_t cipherOffer(uint64_t id)
{
    return offer([id](JSC::JSGlobalObject* realm) {
        auto [context, isDecipher, tagLength, hasTag] = WTF::move(*Ciphers::get(id));
        Ciphers::remove(id);
        auto* global = defaultGlobalObject(realm);
        auto kind = isDecipher ? CipherKind::Decipher : CipherKind::Cipher;
        auto* cipher = JSCipher::create(global->vm(), global->m_JSCipherClassStructure.get(global), global, kind, WTF::move(context), tagLength, 0);
        if (hasTag)
            cipher->m_authTagState = AuthTagState::AuthTagPassedToOpenSSL;
        return cipher;
    });
}

// The members of what getCipherInfo() returns.
static Value cipherFacts(StringView name)
{
    auto cipher = ncrypto::Cipher::FromName(name);
    if (!cipher)
        return {};
    return List { String(cipher.getModeLabel()), cipher.getName().convertToASCIILowercase(), cipher.getNid(), cipher.getKeyLength(),
        cipher.isStreamMode() ? 0 : cipher.getBlockSize(), cipher.getIvLength() };
}

// Key derivation. These may run on any thread.

static Value derived(size_t size, auto fill)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    Buffer key;
    return key.tryGrow(size) && fill(key.begin()) ? Value(WTF::move(key)) : Value();
}

static Value deriveWithPBKDF2(Bytes password, Bytes salt, uint32_t iterations, size_t size, unsigned kind)
{
    return derived(size, [&](uint8_t* key) {
        return PKCS5_PBKDF2_HMAC(byteCast<char>(password.data()), password.size(), salt.data(), salt.size(), iterations, digestAt(kind), size, key);
    });
}

static Value deriveWithHKDF(unsigned kind, Bytes key, Bytes salt, Bytes info, size_t size)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto result = ncrypto::hkdf(digestAt(kind), { key.data(), key.size() }, { info.data(), info.size() }, { salt.data(), salt.size() }, size);
    return result ? Value(Buffer(result.span())) : Value();
}

static bool scryptAllows(uint64_t cost, uint64_t blockSize, uint64_t parallelization, size_t maxMemory)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    return EVP_PBE_validate_scrypt_params(nullptr, 0, nullptr, 0, cost, blockSize, parallelization, maxMemory, nullptr, 0);
}

static Value deriveWithScrypt(Bytes password, Bytes salt, size_t size, uint64_t cost, uint64_t blockSize, uint64_t parallelization, size_t maxMemory)
{
    return derived(size, [&](uint8_t* key) {
        return EVP_PBE_scrypt(byteCast<char>(password.data()), password.size(), salt.data(), salt.size(), cost, blockSize, parallelization, maxMemory, key, size);
    });
}

// What Bun has in Rust. See static_tier_crypto.rs.

struct Lent {
    Lent(std::span<const uint8_t> bytes)
        : data(bytes.data())
        , size(bytes.size())
    {
    }
    Lent(const std::string& text)
        : Lent(byteCast<uint8_t>(std::span(text)))
    {
    }
    const uint8_t* data;
    size_t size;
};
struct Answer {
    Buffer* bytes;
    void (*append)(Buffer*, Lent) = [](Buffer* bytes, Lent more) { bytes->append(std::span(more.data, more.size)); };
};
struct Argon2Costs {
    uint32_t parallelism, tagLength, memory, passes;
};
enum class Verdict : uint8_t {
    No,
    Yes,
    Failure,
};
extern "C" {
void Bun__StaticTier__hasherNamed(Lent name, const Answer&);
void Bun__StaticTier__argon2(uint8_t variant, Lent message, Lent nonce, Lent secret, Lent associated, const Argon2Costs&, const Answer&);
bool Bun__StaticTier__passwordHash(uint8_t algorithm, Lent password, uint32_t cost, uint32_t memoryCost, const Answer&);
Verdict Bun__StaticTier__passwordVerify(uint8_t algorithm, Lent password, Lent hash, const Answer&);
void Bun__StaticTier__uuid7(bool hasTime, uint64_t time, Lent entropy, const Answer&);
void Bun__StaticTier__uuid5(Lent name, Lent space, bool isText, const Answer&);
void Bun__StaticTier__csrfGenerate(Lent secret, Lent session, uint64_t duration, Lent algorithm, const Answer&);
Verdict Bun__StaticTier__csrfVerify(Lent secret, Lent session, uint64_t duration, Lent algorithm, Lent token, uint8_t format);
}

// Undefined if there is none.
template<typename... Parameters> static Value answerOf(void (*ask)(Parameters...), auto&&... given)
{
    Buffer bytes;
    ask(given..., Answer { &bytes });
    return bytes.isEmpty() ? Value() : Value(WTF::move(bytes));
}

// The "algorithm" of a Bun.CryptoHasher.
static String hasherNamed(std::string name)
{
    Buffer answer;
    Bun__StaticTier__hasherNamed(name, { &answer });
    return decode({ byteCast<char>(answer.begin()), answer.size() });
}

static Value deriveWithArgon2(uint8_t variant, Bytes message, Bytes nonce, Bytes secret, Bytes associated, uint32_t parallelism, uint32_t tagLength, uint32_t memory, uint32_t passes)
{
    return answerOf(Bun__StaticTier__argon2, variant, Lent(message), Lent(nonce), Lent(secret), Lent(associated), Argon2Costs { parallelism, tagLength, memory, passes });
}

// A failure of these two is a list with the name of the error.

static Value passwordHash(uint8_t algorithm, Bytes password, uint32_t cost, uint32_t memoryCost)
{
    Buffer answer;
    bool succeeded = Bun__StaticTier__passwordHash(algorithm, Lent(password), cost, memoryCost, { &answer });
    auto text = String::fromUTF8(answer.span());
    return succeeded ? Value(WTF::move(text)) : Value(List { WTF::move(text) });
}

static Value passwordVerify(uint8_t algorithm, Bytes password, std::string hash)
{
    Buffer error;
    auto verdict = Bun__StaticTier__passwordVerify(algorithm, Lent(password), hash, { &error });
    return verdict == Verdict::Failure ? Value(List { String::fromUTF8(error.span()) }) : Value(verdict == Verdict::Yes);
}

// NaN is now.
static Value uuid7(double time, Bytes entropy)
{
    return answerOf(Bun__StaticTier__uuid7, !std::isnan(time), std::isnan(time) ? 0 : static_cast<uint64_t>(time), Lent(entropy));
}

static Value uuid5(std::string name, std::string space, bool isText) { return answerOf(Bun__StaticTier__uuid5, name, space, isText); }

static Value csrfGenerate(std::string secret, std::string session, uint64_t duration, std::string algorithm)
{
    return answerOf(Bun__StaticTier__csrfGenerate, secret, session, duration, algorithm);
}

static Value csrfVerify(std::string secret, std::string session, uint64_t duration, std::string algorithm, std::string token, uint8_t format)
{
    auto verdict = Bun__StaticTier__csrfVerify(secret, session, duration, algorithm, token, format);
    return verdict == Verdict::Failure ? Value() : Value(verdict == Verdict::Yes);
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(bytesCopy), STATIC_NATIVE(callNumbered), STATIC_NATIVE(secretsAreEqual), STATIC_NATIVE(randomBytes),
        STATIC_NATIVE(digestNamed), STATIC_NATIVE(digestSize), STATIC_NATIVE(digestStart), STATIC_NATIVE(digestStartWithKey), STATIC_NATIVE(digestAdd), STATIC_NATIVE(digestEnd), STATIC_NATIVE(digestOf),
        STATIC_NATIVE(cipherStart), STATIC_NATIVE(cipherRelease), STATIC_NATIVE(cipherAdd), STATIC_NATIVE(cipherEnd), STATIC_NATIVE(cipherSetPadding),
        STATIC_NATIVE(cipherSetTag), STATIC_NATIVE(cipherAddAssociated), STATIC_NATIVE(cipherOffer), STATIC_NATIVE(cipherFacts),
        STATIC_NATIVE(deriveWithPBKDF2), STATIC_NATIVE(deriveWithHKDF), STATIC_NATIVE(scryptAllows), STATIC_NATIVE(deriveWithScrypt), STATIC_NATIVE(deriveWithArgon2),
        STATIC_NATIVE(hasherNamed), STATIC_NATIVE(passwordHash), STATIC_NATIVE(passwordVerify), STATIC_NATIVE(uuid7), STATIC_NATIVE(uuid5),
        STATIC_NATIVE(csrfGenerate), STATIC_NATIVE(csrfVerify) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Crypto

#endif
