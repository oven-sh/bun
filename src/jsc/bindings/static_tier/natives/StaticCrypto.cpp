// Digests, ciphers, key derivation and passwords. Undefined leaves the call to the engine.
#include "StaticCrypto.h"

#ifdef HAS_STATIC_TIER

#include "CryptoUtil.h"
#include "JSCipher.h"
#include "UpdateWithUTF8.h"
#include "ZigGlobalObject.h"
#include <openssl/hmac.h>
#include <openssl/rand.h>

namespace Bun::StaticTier::Natives {

Password::Password(const Argument& given)
    : span(given.bytes)
{
    auto text = given.text;
    span& bytes = *this;
    if (text.isEmpty())
        return;
    size_t size = text.is8Bit() ? Bun__encoding__byteLengthLatin1AsUTF8(text.span8().data(), text.length()) : Bun__encoding__byteLengthUTF16AsUTF8(text.span16().data(), text.length());
    if (text.is8Bit() && size == text.length()) {
        bytes = byteCast<uint8_t>(text.span8());
        return;
    }
    m_copy = std::make_unique_for_overwrite<uint8_t[]>(size);
    bytes = { m_copy.get(), size };
    constexpr auto utf8 = static_cast<uint8_t>(WebCore::BufferEncodingType::utf8);
    size_t written = text.is8Bit() ? Bun__encoding__writeLatin1(text.span8().data(), text.length(), m_copy.get(), size, utf8) : Bun__encoding__writeUTF16(text.span16().data(), text.length(), m_copy.get(), size, utf8);
    RELEASE_ASSERT(written == size);
}

Password::~Password()
{
    if (m_copy)
        OPENSSL_cleanse(m_copy.get(), size());
}

} // namespace Bun::StaticTier::Natives

namespace Bun::StaticTier::Natives::Crypto {

Value cryptoFailure(uint32_t error, const char* message)
{
    auto details = describeCryptoError(error, message);
    ERR_clear_error();
    auto text = [](const String& x) { return x.isNull() ? emptyString() : x; };
    return List { details.message, List(details.stack.begin(), details.stack.end()), text(details.library), text(details.function), text(details.reason), text(details.code) };
}

static Buffer bytesCopy(Bytes bytes) { return Buffer(bytes); }

static void secretWipe(Bytes bytes) { OPENSSL_cleanse(bytes.data(), bytes.size()); }

Block asSecret(Buffer&& bytes)
{
    struct Secret {
        Buffer bytes;
        ~Secret() { secretWipe(bytes.mutableSpan()); }
    };
    auto owner = std::make_shared<Secret>();
    owner->bytes = WTF::move(bytes);
    return { { owner, owner->bytes.begin() }, owner->bytes.size() };
}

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

static ncrypto::Cipher cipherNamed(StringView name)
{
    // The search takes as long as a short message.
    if (name == "aes-256-gcm"_s)
        return EVP_aes_256_gcm();
    if (name == "aes-128-gcm"_s)
        return EVP_aes_128_gcm();
    return name == "aes-256-cbc"_s ? ncrypto::Cipher(EVP_aes_256_cbc()) : ncrypto::Cipher::FromName(name);
}

// Its number, or which of "iv" and "key" has a wrong length.
static Value cipherStart(bool isDecipher, StringView name, Bytes key, Bytes iv, uint32_t tagLength)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto cipher = cipherNamed(name);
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

// The same without a copy, if as many bytes come out as go in.
static bool cipherAddInto(uint64_t id, Bytes data, Bytes out)
{
    auto& context = Ciphers::get(id)->context;
    size_t written;
    if (out.size() == data.size() && EVP_CipherUpdate_ex(context, out.data(), &written, out.size(), data.data(), data.size()))
        return true;
    ERR_clear_error();
    return false;
}

// As in ciphers.js.
static unsigned cipherOutput(uint64_t id)
{
    enum : unsigned { Blocks,
        Stream,
        StreamAndTag };
    auto* cipher = Ciphers::get(id);
    if (cipher->tagLength)
        return cipher->isDecipher ? Stream : StreamAndTag;
    return cipher->context.getMode() == EVP_CIPH_CTR_MODE ? Stream : Blocks;
}

// The tag if it makes one, or else the last bytes. The cipher is gone then.
static Value cipherEnd(uint64_t id)
{
    ncrypto::ClearErrorOnReturn clearErrors;
    auto [context, isDecipher, tagLength, hasTag] = WTF::move(*Ciphers::get(id));
    Ciphers::remove(id);
    auto failure = [&] { return cryptoFailure(ERR_peek_error(), tagLength ? "Unsupported state or unable to authenticate data" : "Unsupported state"); };
    std::array<uint8_t, EVP_MAX_BLOCK_LENGTH> out;
    size_t written = 0;
    if ((isDecipher && tagLength && !hasTag) || !EVP_CipherFinal_ex2(context, out.data(), &written, out.size()))
        return failure();
    if (isDecipher || !tagLength)
        return Buffer(std::span(out).first(written));
    RELEASE_ASSERT(!written);
    Buffer tag(*tagLength);
    if (!context.getAeadTag(tag.size(), tag.begin()))
        return failure();
    return tag;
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

static Value deriveWithPBKDF2(Password password, Password salt, uint32_t iterations, size_t size, unsigned kind)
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

static Value deriveWithScrypt(Password password, Password salt, size_t size, uint64_t cost, uint64_t blockSize, uint64_t parallelization, size_t maxMemory)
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
using UUIDBytes = std::array<uint8_t, 16>;
extern "C" {
void Bun__StaticTier__hasherNamed(Lent name, const Answer&);
void Bun__StaticTier__argon2(uint8_t variant, Lent message, Lent nonce, Lent secret, Lent associated, const Argon2Costs&, const Answer&);
bool Bun__StaticTier__passwordHash(uint8_t algorithm, Lent password, uint32_t cost, uint32_t memoryCost, const Answer&);
Verdict Bun__StaticTier__passwordVerify(uint8_t algorithm, Lent password, Lent hash, const Answer&);
void Bun__StaticTier__uuid7(bool hasTime, uint64_t time, const uint8_t entropy[10], UUIDBytes&);
bool Bun__StaticTier__uuid5(Lent name, Lent space, bool isText, UUIDBytes&);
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

static Value deriveWithArgon2(uint8_t variant, Password message, Bytes nonce, Password secret, Password associated, uint32_t parallelism, uint32_t tagLength, uint32_t memory, uint32_t passes)
{
    return answerOf(Bun__StaticTier__argon2, variant, Lent(message), Lent(nonce), Lent(secret), Lent(associated), Argon2Costs { parallelism, tagLength, memory, passes });
}

// A failure of these two is a list with the name of the error.

static Value passwordHash(uint8_t algorithm, Password password, uint32_t cost, uint32_t memoryCost)
{
    Buffer answer;
    bool succeeded = Bun__StaticTier__passwordHash(algorithm, Lent(password), cost, memoryCost, { &answer });
    auto text = String::fromUTF8(answer.span());
    return succeeded ? Value(WTF::move(text)) : Value(List { WTF::move(text) });
}

static Value passwordVerify(uint8_t algorithm, Password password, Password hash)
{
    Buffer error;
    auto verdict = Bun__StaticTier__passwordVerify(algorithm, Lent(password), Lent(hash), { &error });
    return verdict == Verdict::Failure ? Value(List { String::fromUTF8(error.span()) }) : Value(verdict == Verdict::Yes);
}

// True if there is room for the text, which it writes there.
static Value textOrBytes(const UUIDBytes& bytes, Bytes text)
{
    if (text.size() != 36)
        return Buffer(std::span(bytes));
    for (size_t at = 0; uint8_t byte : bytes) {
        if (at == 8 || at == 13 || at == 18 || at == 23)
            text[at++] = '-';
        text[at++] = "0123456789abcdef"[byte >> 4];
        text[at++] = "0123456789abcdef"[byte & 15];
    }
    return true;
}

// NaN is now.
static Value uuid7(double time, Bytes entropy, Bytes text)
{
    UUIDBytes bytes {};
    RELEASE_ASSERT(entropy.size() == 10);
    Bun__StaticTier__uuid7(!std::isnan(time), std::isnan(time) ? 0 : static_cast<uint64_t>(time), entropy.data(), bytes);
    return textOrBytes(bytes, text);
}

static Value uuid5(std::string name, std::string space, bool isText, Bytes text)
{
    UUIDBytes bytes {};
    return Bun__StaticTier__uuid5(name, space, isText, bytes) ? textOrBytes(bytes, text) : Value();
}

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
    static constexpr Native natives[] = { STATIC_NATIVE(bytesCopy), STATIC_NATIVE(secretWipe), STATIC_NATIVE(callNumbered), STATIC_NATIVE(secretsAreEqual), STATIC_NATIVE(randomBytes),
        STATIC_NATIVE(digestNamed), STATIC_NATIVE(digestSize), STATIC_NATIVE(digestStart), STATIC_NATIVE(digestStartWithKey), STATIC_NATIVE(digestAdd), STATIC_NATIVE(digestEnd), STATIC_NATIVE(digestOf),
        STATIC_NATIVE(cipherStart), STATIC_NATIVE(cipherRelease), STATIC_NATIVE(cipherAdd), STATIC_NATIVE(cipherAddInto), STATIC_NATIVE(cipherOutput), STATIC_NATIVE(cipherEnd), STATIC_NATIVE(cipherSetPadding),
        STATIC_NATIVE(cipherSetTag), STATIC_NATIVE(cipherAddAssociated), STATIC_NATIVE(cipherOffer), STATIC_NATIVE(cipherFacts),
        STATIC_NATIVE(deriveWithPBKDF2), STATIC_NATIVE(deriveWithHKDF), STATIC_NATIVE(scryptAllows), STATIC_NATIVE(deriveWithScrypt), STATIC_NATIVE(deriveWithArgon2),
        STATIC_NATIVE(hasherNamed), STATIC_NATIVE(passwordHash), STATIC_NATIVE(passwordVerify), STATIC_NATIVE(uuid7), STATIC_NATIVE(uuid5),
        STATIC_NATIVE(csrfGenerate), STATIC_NATIVE(csrfVerify) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Crypto

#endif
