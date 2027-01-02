// The private header below is written against the C++ API, which the define (Windows) leaves out.
#undef BORINGSSL_NO_CXX

#include "CipherModes.h"

#include <algorithm>
#include <cstring>
#include <utility>
#include <openssl/aes.h>
#include <openssl/chacha.h>
#include <openssl/des.h>
#include <openssl/mem.h>
#include <openssl/nid.h>
#include <openssl/poly1305.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
// For the fields of EVP_CIPHER.
#include <../crypto/fipsmodule/cipher/internal.h>

namespace Bun::CipherModes {

template<typename State> static State& cipherState(EVP_CIPHER_CTX* ctx) { return *static_cast<State*>(ctx->cipher_data); }

// Bits of EVP_CIPHER::flags that BoringSSL does not use.
constexpr uint32_t ctsFlag = 1 << 24;
constexpr uint32_t paddedFlag = 1 << 25;
constexpr uint32_t inverseFlag = 1 << 26;
constexpr uint32_t commonFlags = EVP_CIPH_CUSTOM_IV | EVP_CIPH_CTRL_INIT;
constexpr uint32_t aeadFlags = commonFlags | EVP_CIPH_FLAG_CUSTOM_CIPHER | EVP_CIPH_FLAG_AEAD_CIPHER;

static int refuseUpdate(EVP_CIPHER_CTX*, uint8_t*, const uint8_t*, size_t) { return 0; }

static int clearOnInit(EVP_CIPHER_CTX* ctx, int type, int, void*)
{
    if (type != EVP_CTRL_INIT)
        return -1;
    memset(ctx->cipher_data, 0, ctx->cipher->ctx_size);
    return 1;
}

static bool setAesKey(EVP_CIPHER_CTX* ctx, const uint8_t* key, bool encrypts, AES_KEY& out)
{
    return !(encrypts ? AES_set_encrypt_key : AES_set_decrypt_key)(key, ctx->key_len * 8, &out);
}

// MARK: - AES-CCM (RFC 3610)

struct Ccm {
    AES_KEY key;
    uint8_t nonce[13];
    uint8_t mac[16];
    uint8_t tag[16];
    size_t nonceLength;
    size_t tagLength;
    size_t messageLength;
    bool hasMessageLength;
    bool hasMessage;
    bool hasAad;
    bool hasTag;
    bool hasFailed;

    void block(uint8_t flags, size_t number, uint8_t out[16]) const
    {
        out[0] = flags | static_cast<uint8_t>(14 - nonceLength);
        memcpy(out + 1, nonce, nonceLength);
        for (size_t i = 15; i > nonceLength; --i, number >>= 8)
            out[i] = static_cast<uint8_t>(number);
    }

    void startMac()
    {
        block(static_cast<uint8_t>((hasAad ? 0x40 : 0) | ((tagLength - 2) / 2) << 3), messageLength, mac);
        AES_encrypt(mac, mac, &key);
    }

    // The last block is padded with zeros.
    void authenticate(std::span<const uint8_t> data)
    {
        uint8_t discarded[1024];
        while (data.size() >= 16) {
            size_t length = std::min(sizeof(discarded), data.size() & ~size_t { 15 });
            AES_cbc_encrypt(data.data(), discarded, length, &key, mac, AES_ENCRYPT);
            data = data.subspan(length);
        }
        OPENSSL_cleanse(discarded, sizeof(discarded));
        if (data.empty())
            return;
        for (size_t i = 0; i < data.size(); ++i)
            mac[i] ^= data[i];
        AES_encrypt(mac, mac, &key);
    }
};

static int ccmInit(EVP_CIPHER_CTX* ctx, const uint8_t* key, const uint8_t* iv, int)
{
    auto& ccm = cipherState<Ccm>(ctx);
    memcpy(ccm.nonce, iv, ccm.nonceLength);
    return setAesKey(ctx, key, true, ccm.key);
}

static int ccmControl(EVP_CIPHER_CTX* ctx, int type, int length, void* data)
{
    auto& ccm = cipherState<Ccm>(ctx);
    switch (type) {
    case EVP_CTRL_INIT:
        ccm = { .nonceLength = 7, .tagLength = 12 };
        return 1;
    case EVP_CTRL_AEAD_SET_IVLEN:
        if (length < 7 || length > 13)
            return 0;
        ccm.nonceLength = length;
        return 1;
    case EVP_CTRL_AEAD_SET_TAG:
        if (length < 4 || length > 16 || length & 1 || (data && ctx->encrypt))
            return 0;
        ccm.tagLength = length;
        if (data) {
            memcpy(ccm.tag, data, length);
            ccm.hasTag = true;
        }
        return 1;
    case EVP_CTRL_AEAD_GET_TAG:
        if (!ctx->encrypt || !ccm.hasTag || static_cast<size_t>(length) != ccm.tagLength)
            return 0;
        memcpy(data, ccm.tag, length);
        return 1;
    default:
        return -1;
    }
}

bool setCcmMessageLength(EVP_CIPHER_CTX* ctx, size_t length)
{
    auto& ccm = cipherState<Ccm>(ctx);
    if (ccm.hasMessage)
        return false;
    ccm.messageLength = length;
    ccm.hasMessageLength = true;
    ccm.hasAad = false;
    return true;
}

static int ccmUpdateAad(EVP_CIPHER_CTX* ctx, const uint8_t* in, size_t length)
{
    auto& ccm = cipherState<Ccm>(ctx);
    if (!length)
        return 1;
    if (!ccm.hasMessageLength || length > UINT32_MAX)
        return 0;
    ccm.hasAad = true;
    ccm.startMac();

    uint8_t first[16] = {};
    size_t used = 0;
    if (length >= 0xff00) {
        first[used++] = 0xff;
        first[used++] = 0xfe;
        first[used++] = static_cast<uint8_t>(length >> 24);
        first[used++] = static_cast<uint8_t>(length >> 16);
    }
    first[used++] = static_cast<uint8_t>(length >> 8);
    first[used++] = static_cast<uint8_t>(length);
    size_t head = std::min(length, sizeof(first) - used);
    memcpy(first + used, in, head);
    ccm.authenticate(first);
    ccm.authenticate({ in + head, length - head });
    return 1;
}

static std::optional<size_t> ccmCipher(EVP_CIPHER_CTX* ctx, std::span<uint8_t> out, std::span<const uint8_t> in)
{
    auto& ccm = cipherState<Ccm>(ctx);
    if (ctx->encrypt && ccm.hasTag && !ccm.hasFailed && in.empty())
        return 0;
    if (!ccm.hasMessageLength)
        setCcmMessageLength(ctx, in.size());
    ccm.hasMessage = true;
    ccm.hasFailed |= ccm.hasTag == !!ctx->encrypt || ccm.messageLength != in.size();
    if (ccm.hasFailed)
        return std::nullopt;
    if (!ccm.hasAad)
        ccm.startMac();

    uint8_t counter[16];
    uint8_t keyStream[16];
    unsigned position = 0;
    out = out.first(in.size());
    ccm.block(0, 1, counter);
    if (ctx->encrypt)
        ccm.authenticate(in);
    AES_ctr128_encrypt(in.data(), out.data(), in.size(), &ccm.key, counter, keyStream, &position);
    if (!ctx->encrypt)
        ccm.authenticate(out);

    ccm.block(0, 0, counter);
    AES_encrypt(counter, keyStream, &ccm.key);
    for (size_t i = 0; i < 16; ++i)
        ccm.mac[i] ^= keyStream[i];
    OPENSSL_cleanse(keyStream, sizeof(keyStream));

    if (ctx->encrypt) {
        memcpy(ccm.tag, ccm.mac, ccm.tagLength);
        ccm.hasTag = true;
        return in.size();
    }
    ccm.hasTag = false;
    if (CRYPTO_memcmp(ccm.mac, ccm.tag, ccm.tagLength)) {
        OPENSSL_cleanse(out.data(), out.size());
        return std::nullopt;
    }
    return in.size();
}

// Only when encrypting.
static int ccmFinal(EVP_CIPHER_CTX* ctx)
{
    auto& ccm = cipherState<Ccm>(ctx);
    return ccm.hasTag ? !ccm.hasFailed : ccmCipher(ctx, {}, {}).has_value();
}

// MARK: - ChaCha20-Poly1305 (RFC 8439)

struct ChaChaPoly {
    poly1305_state mac;
    uint8_t key[32];
    uint8_t nonce[12];
    uint8_t tag[16];
    uint64_t aadLength;
    uint64_t textLength;
    size_t tagLength;
    bool isAadPadded;
    bool hasTag;

    void pad(uint64_t length)
    {
        static const uint8_t zeros[16] = {};
        CRYPTO_poly1305_update(&mac, zeros, (16 - length % 16) % 16);
    }

    void finishAad()
    {
        if (!std::exchange(isAadPadded, true))
            pad(aadLength);
    }
};

static int chachaPolyInit(EVP_CIPHER_CTX* ctx, const uint8_t* key, const uint8_t* iv, int)
{
    auto& state = cipherState<ChaChaPoly>(ctx);
    memcpy(state.key, key, sizeof(state.key));
    memcpy(state.nonce, iv, sizeof(state.nonce));
    uint8_t macKey[32] = {};
    CRYPTO_chacha_20(macKey, macKey, sizeof(macKey), state.key, state.nonce, 0);
    CRYPTO_poly1305_init(&state.mac, macKey);
    OPENSSL_cleanse(macKey, sizeof(macKey));
    return 1;
}

static int chachaPolyControl(EVP_CIPHER_CTX* ctx, int type, int length, void* data)
{
    auto& state = cipherState<ChaChaPoly>(ctx);
    switch (type) {
    case EVP_CTRL_INIT:
        state = { .tagLength = 16 };
        return 1;
    case EVP_CTRL_AEAD_SET_IVLEN:
        return length == sizeof(state.nonce);
    case EVP_CTRL_AEAD_SET_TAG:
        if (length < 1 || length > 16 || (data && ctx->encrypt))
            return 0;
        state.tagLength = length;
        if (data) {
            memcpy(state.tag, data, length);
            state.hasTag = true;
        }
        return 1;
    case EVP_CTRL_AEAD_GET_TAG:
        if (!ctx->encrypt || !state.hasTag || length < 1 || length > 16)
            return 0;
        memcpy(data, state.tag, length);
        return 1;
    default:
        return -1;
    }
}

static int chachaPolyUpdateAad(EVP_CIPHER_CTX* ctx, const uint8_t* in, size_t length)
{
    auto& state = cipherState<ChaChaPoly>(ctx);
    if (state.textLength)
        return !length;
    CRYPTO_poly1305_update(&state.mac, in, length);
    state.aadLength += length;
    return 1;
}

static int chachaPolyUpdate(EVP_CIPHER_CTX* ctx, uint8_t* out, const uint8_t* in, size_t length)
{
    auto& state = cipherState<ChaChaPoly>(ctx);
    // The block counter has 32 bits, and block 0 is the key of the MAC.
    constexpr uint64_t maxTextLength = (uint64_t { 1 } << 38) - 64;
    if (length > maxTextLength - state.textLength)
        return 0;
    state.finishAad();

    // `in` is read once, so that what is decrypted is what is authenticated even if it is shared memory.
    memcpy(out, in, length);
    if (!ctx->encrypt)
        CRYPTO_poly1305_update(&state.mac, out, length);
    size_t head = 0;
    if (size_t offset = state.textLength % 64) {
        uint8_t block[64] = {};
        head = std::min(length, sizeof(block) - offset);
        memcpy(block + offset, out, head);
        CRYPTO_chacha_20(block, block, sizeof(block), state.key, state.nonce, static_cast<uint32_t>(1 + state.textLength / 64));
        memcpy(out, block + offset, head);
        OPENSSL_cleanse(block, sizeof(block));
    }
    CRYPTO_chacha_20(out + head, out + head, length - head, state.key, state.nonce, static_cast<uint32_t>(1 + (state.textLength + head) / 64));
    if (ctx->encrypt)
        CRYPTO_poly1305_update(&state.mac, out, length);
    state.textLength += length;
    return 1;
}

static int chachaPolyFinal(EVP_CIPHER_CTX* ctx)
{
    auto& state = cipherState<ChaChaPoly>(ctx);
    state.finishAad();
    state.pad(state.textLength);
    uint8_t lengths[16];
    for (size_t i = 0; i < 8; ++i) {
        lengths[i] = static_cast<uint8_t>(state.aadLength >> (8 * i));
        lengths[8 + i] = static_cast<uint8_t>(state.textLength >> (8 * i));
    }
    CRYPTO_poly1305_update(&state.mac, lengths, sizeof(lengths));
    if (ctx->encrypt) {
        CRYPTO_poly1305_finish(&state.mac, state.tag);
        state.hasTag = true;
        return 1;
    }
    uint8_t tag[16];
    CRYPTO_poly1305_finish(&state.mac, tag);
    return state.hasTag && !CRYPTO_memcmp(tag, state.tag, state.tagLength);
}

// MARK: - AES-CBC-CTS (NIST SP 800-38A addendum)

struct Cts {
    AES_KEY key;
    uint8_t iv[16];
    CtsMode mode;
};

static int ctsInit(EVP_CIPHER_CTX* ctx, const uint8_t* key, const uint8_t* iv, int encrypts)
{
    auto& cts = cipherState<Cts>(ctx);
    memcpy(cts.iv, iv, sizeof(cts.iv));
    return setAesKey(ctx, key, encrypts, cts.key);
}

bool isCts(const EVP_CIPHER* cipher) { return cipher->flags & ctsFlag; }

void setCtsMode(EVP_CIPHER_CTX* ctx, CtsMode mode) { cipherState<Cts>(ctx).mode = mode; }

static std::optional<size_t> ctsCipher(EVP_CIPHER_CTX* ctx, std::span<uint8_t> out, std::span<const uint8_t> in)
{
    auto& cts = cipherState<Cts>(ctx);
    if (in.size() < 16)
        return std::nullopt;
    if (in.size() == 16) {
        AES_cbc_encrypt(in.data(), out.data(), 16, &cts.key, cts.iv, ctx->encrypt);
        return 16;
    }

    // The last block of the plaintext has `partial` bytes, and as many are left of the last but one of the ciphertext.
    size_t partial = (in.size() - 1) % 16 + 1;
    size_t head = in.size() - partial - 16;
    bool isSwapped = cts.mode == CtsMode::CS3 || (cts.mode == CtsMode::CS2 && partial != 16);
    size_t truncatedBlockOffset = head + (isSwapped ? 16 : 0);
    size_t lastBlockOffset = head + (isSwapped ? 0 : partial);

    uint8_t tail[32] = {};
    AES_cbc_encrypt(in.data(), out.data(), head, &cts.key, cts.iv, ctx->encrypt);
    if (ctx->encrypt) {
        memcpy(tail, &in[head], 16 + partial);
        AES_cbc_encrypt(tail, tail, 32, &cts.key, cts.iv, AES_ENCRYPT);
        memcpy(&out[truncatedBlockOffset], tail, partial);
        memcpy(&out[lastBlockOffset], tail + 16, 16);
    } else {
        memcpy(tail + 16, &in[lastBlockOffset], 16);
        AES_decrypt(tail + 16, tail, &cts.key);
        memcpy(tail, &in[truncatedBlockOffset], partial);
        AES_cbc_encrypt(tail, tail, 32, &cts.key, cts.iv, AES_DECRYPT);
        memcpy(&out[head], tail, 16 + partial);
    }
    OPENSSL_cleanse(tail, sizeof(tail));
    return in.size();
}

// MARK: - AES key wrap (RFC 3394, RFC 5649)

struct AesWrap {
    AES_KEY key;
    uint8_t iv[8];
    void (*block)(const uint8_t*, uint8_t*, const AES_KEY*);
};

static int aesWrapInit(EVP_CIPHER_CTX* ctx, const uint8_t* key, const uint8_t* iv, int encrypts)
{
    auto& wrap = cipherState<AesWrap>(ctx);
    bool isForward = !!encrypts != !!(ctx->cipher->flags & inverseFlag);
    memcpy(wrap.iv, iv, ctx->cipher->iv_len);
    wrap.block = isForward ? AES_encrypt : AES_decrypt;
    return setAesKey(ctx, key, isForward, wrap.key);
}

// `data` is the integrity block and then the blocks of the key.
static void aesWrapRounds(const AesWrap& wrap, std::span<uint8_t> data, bool wraps)
{
    if (data.size() == 16)
        return wrap.block(data.data(), data.data(), &wrap.key);

    uint64_t blocks = data.size() / 8 - 1;
    uint8_t buffer[16];
    memcpy(buffer, data.data(), 8);
    for (uint64_t i = 0; i < 6 * blocks; ++i) {
        uint64_t step = wraps ? i + 1 : 6 * blocks - i;
        uint8_t* block = &data[8 * (1 + (step - 1) % blocks)];
        auto xorStepCounter = [&] {
            for (size_t j = 0; j < 8; ++j)
                buffer[7 - j] ^= static_cast<uint8_t>(step >> (8 * j));
        };
        memcpy(buffer + 8, block, 8);
        if (!wraps)
            xorStepCounter();
        wrap.block(buffer, buffer, &wrap.key);
        if (wraps)
            xorStepCounter();
        memcpy(block, buffer + 8, 8);
    }
    memcpy(data.data(), buffer, 8);
    OPENSSL_cleanse(buffer, sizeof(buffer));
}

static std::optional<size_t> aesWrapWithBoringSSL(EVP_CIPHER_CTX* ctx, std::span<uint8_t> out, std::span<const uint8_t> in)
{
    auto& wrap = cipherState<AesWrap>(ctx);
    size_t length = 0;
    bool isValid;
    if (ctx->cipher->flags & paddedFlag)
        isValid = (ctx->encrypt ? AES_wrap_key_padded : AES_unwrap_key_padded)(&wrap.key, out.data(), &length, out.size(), in.data(), in.size());
    else {
        int result = (ctx->encrypt ? AES_wrap_key : AES_unwrap_key)(&wrap.key, wrap.iv, out.data(), in.data(), in.size());
        isValid = result >= 0;
        length = result;
    }
    if (isValid)
        return length;
    // They leave what they decrypted.
    OPENSSL_cleanse(out.data(), out.size());
    return std::nullopt;
}

static std::optional<size_t> aesWrapCipher(EVP_CIPHER_CTX* ctx, std::span<uint8_t> out, std::span<const uint8_t> in)
{
    auto& wrap = cipherState<AesWrap>(ctx);
    bool isPadded = ctx->cipher->flags & paddedFlag;
    // BoringSSL has neither the inverse cipher nor an IV for padding other than the RFC's.
    constexpr uint8_t paddingIv[] = { 0xa6, 0x59, 0x59, 0xa6 };
    if (!(ctx->cipher->flags & inverseFlag) && (!isPadded || !memcmp(wrap.iv, paddingIv, sizeof(paddingIv))))
        return aesWrapWithBoringSSL(ctx, out, in);

    size_t minKeyLength = isPadded ? 8 : 16;

    if (ctx->encrypt) {
        if (!isPadded && (in.size() % 8 || in.size() < minKeyLength))
            return std::nullopt;
        out = out.first(8 + (in.size() + 7) / 8 * 8);
        memcpy(out.data(), wrap.iv, 8);
        if (isPadded) {
            for (size_t i = 0; i < 4; ++i)
                out[7 - i] = static_cast<uint8_t>(in.size() >> (8 * i));
        }
        memset(&out[out.size() - 8], 0, 8);
        memcpy(&out[8], in.data(), in.size());
        aesWrapRounds(wrap, out, true);
        return out.size();
    }

    if (in.size() % 8 || in.size() < 8 + minKeyLength)
        return std::nullopt;
    out = out.first(in.size());
    memcpy(out.data(), in.data(), in.size());
    aesWrapRounds(wrap, out, false);

    size_t length = out.size() - 8;
    bool isValid = !CRYPTO_memcmp(out.data(), wrap.iv, ctx->cipher->iv_len);
    if (isPadded) {
        size_t claimed = size_t { out[4] } << 24 | size_t { out[5] } << 16 | size_t { out[6] } << 8 | out[7];
        isValid &= (claimed <= length) & (claimed + 8 > length);
        uint8_t padding = 0;
        for (size_t i = length - 7; i < length; ++i)
            padding |= out[8 + i] & -static_cast<uint8_t>(i >= claimed);
        isValid &= !padding;
        length = claimed;
    }
    if (!isValid) {
        OPENSSL_cleanse(out.data(), out.size());
        return std::nullopt;
    }
    memmove(out.data(), &out[8], length);
    return length;
}

// MARK: - Triple DES key wrap (RFC 3217)

struct DesWrap {
    DES_key_schedule keys[3];

    void cbc(std::span<uint8_t> data, const uint8_t iv[8], int encrypts) const
    {
        DES_cblock chain;
        memcpy(chain.bytes, iv, 8);
        DES_ede3_cbc_encrypt(data.data(), data.data(), data.size(), &keys[0], &keys[1], &keys[2], &chain, encrypts);
    }
};

static int desWrapInit(EVP_CIPHER_CTX* ctx, const uint8_t* key, const uint8_t*, int)
{
    for (size_t i = 0; i < 3; ++i)
        DES_set_key(reinterpret_cast<const DES_cblock*>(key + 8 * i), &cipherState<DesWrap>(ctx).keys[i]);
    return 1;
}

static std::optional<size_t> desWrapCipher(EVP_CIPHER_CTX* ctx, std::span<uint8_t> out, std::span<const uint8_t> in)
{
    static const uint8_t outerIv[8] = { 0x4a, 0xdd, 0xa2, 0x2c, 0x79, 0xe8, 0x21, 0x05 };
    auto& wrap = cipherState<DesWrap>(ctx);
    uint8_t digest[SHA_DIGEST_LENGTH];
    if (in.size() % 8)
        return std::nullopt;

    if (ctx->encrypt) {
        out = out.first(in.size() + 16);
        RAND_bytes(out.data(), 8);
        memcpy(&out[8], in.data(), in.size());
        SHA1(&out[8], in.size(), digest);
        memcpy(&out[8 + in.size()], digest, 8);
        OPENSSL_cleanse(digest, sizeof(digest));
        wrap.cbc(out.subspan(8), out.data(), DES_ENCRYPT);
        std::ranges::reverse(out);
        wrap.cbc(out, outerIv, DES_ENCRYPT);
        return out.size();
    }

    if (in.size() < 24)
        return std::nullopt;
    out = out.first(in.size());
    memcpy(out.data(), in.data(), in.size());
    wrap.cbc(out, outerIv, DES_DECRYPT);
    std::ranges::reverse(out);
    wrap.cbc(out.subspan(8), out.data(), DES_DECRYPT);
    size_t length = out.size() - 16;
    SHA1(&out[8], length, digest);
    bool isValid = !CRYPTO_memcmp(digest, &out[8 + length], 8);
    OPENSSL_cleanse(digest, sizeof(digest));
    if (!isValid) {
        OPENSSL_cleanse(out.data(), out.size());
        return std::nullopt;
    }
    memmove(out.data(), &out[8], length);
    return length;
}

// MARK: -

static constexpr EVP_CIPHER ccm(int nid, unsigned bits)
{
    return { .nid = nid, .block_size = 1, .key_len = bits / 8, .iv_len = 12, .ctx_size = sizeof(Ccm), .flags = EVP_CIPH_CCM_MODE | aeadFlags, .init = ccmInit, .cipher_update = refuseUpdate, .cipher_final = ccmFinal, .update_aad = ccmUpdateAad, .ctrl = ccmControl };
}

static constexpr EVP_CIPHER cts(unsigned bits)
{
    return { .nid = NID_undef, .block_size = 16, .key_len = bits / 8, .iv_len = 16, .ctx_size = sizeof(Cts), .flags = EVP_CIPH_CBC_MODE | commonFlags | ctsFlag, .init = ctsInit, .cipher_update = refuseUpdate, .ctrl = clearOnInit };
}

static constexpr EVP_CIPHER aesWrap(int nid, unsigned bits, uint32_t flags)
{
    return { .nid = nid, .block_size = 8, .key_len = bits / 8, .iv_len = flags & paddedFlag ? 4u : 8u, .ctx_size = sizeof(AesWrap), .flags = EVP_CIPH_WRAP_MODE | commonFlags | flags, .init = aesWrapInit, .cipher_update = refuseUpdate, .ctrl = clearOnInit };
}

static constexpr EVP_CIPHER chachaPoly { .nid = NID_chacha20_poly1305, .block_size = 1, .key_len = 32, .iv_len = 12, .ctx_size = sizeof(ChaChaPoly), .flags = EVP_CIPH_STREAM_CIPHER | aeadFlags, .init = chachaPolyInit, .cipher_update = chachaPolyUpdate, .cipher_final = chachaPolyFinal, .update_aad = chachaPolyUpdateAad, .ctrl = chachaPolyControl };

static constexpr EVP_CIPHER desWrap { .nid = NID_id_smime_alg_CMS3DESwrap, .block_size = 8, .key_len = 24, .iv_len = 0, .ctx_size = sizeof(DesWrap), .flags = EVP_CIPH_WRAP_MODE | commonFlags, .init = desWrapInit, .cipher_update = refuseUpdate, .ctrl = clearOnInit };

#define DEFINE_AES_CIPHERS(bits)                                                                        \
    static constexpr EVP_CIPHER ccm##bits = ccm(NID_aes_##bits##_ccm, bits);                            \
    static constexpr EVP_CIPHER cts##bits = cts(bits);                                                  \
    static constexpr EVP_CIPHER wrap##bits = aesWrap(NID_id_aes##bits##_wrap, bits, 0);                 \
    static constexpr EVP_CIPHER wrapPad##bits = aesWrap(NID_id_aes##bits##_wrap_pad, bits, paddedFlag); \
    static constexpr EVP_CIPHER wrapInv##bits = aesWrap(NID_undef, bits, inverseFlag);                  \
    static constexpr EVP_CIPHER wrapPadInv##bits = aesWrap(NID_undef, bits, paddedFlag | inverseFlag);
DEFINE_AES_CIPHERS(128)
DEFINE_AES_CIPHERS(192)
DEFINE_AES_CIPHERS(256)
#undef DEFINE_AES_CIPHERS

#define AES_NAMES(bits)                                      \
    { "aes-" #bits "-ccm", &ccm##bits },                     \
        { "id-aes" #bits "-ccm", &ccm##bits },               \
        { "aes-" #bits "-cbc-cts", &cts##bits },             \
        { "aes-" #bits "-wrap", &wrap##bits },               \
        { "aes" #bits "-wrap", &wrap##bits },                \
        { "id-aes" #bits "-wrap", &wrap##bits },             \
        { "aes-" #bits "-wrap-pad", &wrapPad##bits },        \
        { "aes" #bits "-wrap-pad", &wrapPad##bits },         \
        { "id-aes" #bits "-wrap-pad", &wrapPad##bits },      \
        { "aes-" #bits "-wrap-inv", &wrapInv##bits },        \
        { "aes" #bits "-wrap-inv", &wrapInv##bits },         \
        { "aes-" #bits "-wrap-pad-inv", &wrapPadInv##bits }, \
    {                                                        \
        "aes" #bits "-wrap-pad-inv", &wrapPadInv##bits       \
    }
static constexpr Name allNames[] = {
    AES_NAMES(128),
    AES_NAMES(192),
    AES_NAMES(256),
    { "chacha20-poly1305", &chachaPoly },
    { "des3-wrap", &desWrap },
    { "id-smime-alg-cms3deswrap", &desWrap },
};
#undef AES_NAMES

std::span<const Name> names() { return allNames; }

const EVP_CIPHER* fromNid(int nid)
{
    auto* found = std::ranges::find_if(allNames, [&](auto& item) { return item.cipher->nid == nid; });
    return nid == NID_undef || found == std::end(allNames) ? nullptr : found->cipher;
}

const char* customCipherName(const EVP_CIPHER* cipher)
{
    auto* found = std::ranges::find(allNames, cipher, &Name::cipher);
    return found == std::end(allNames) ? nullptr : found->name.data();
}

bool takesWholeMessage(const EVP_CIPHER* cipher)
{
    auto mode = EVP_CIPHER_mode(cipher);
    return mode == EVP_CIPH_CCM_MODE || mode == EVP_CIPH_WRAP_MODE || isCts(cipher);
}

std::optional<size_t> cipherWholeMessage(EVP_CIPHER_CTX* ctx, std::span<uint8_t> out, std::span<const uint8_t> in)
{
    if (EVP_CIPHER_CTX_mode(ctx) == EVP_CIPH_CCM_MODE)
        return ccmCipher(ctx, out, in);
    if (isCts(ctx->cipher))
        return ctsCipher(ctx, out, in);
    if (in.empty())
        return 0;
    return ctx->cipher == &desWrap ? desWrapCipher(ctx, out, in) : aesWrapCipher(ctx, out, in);
}

} // namespace Bun::CipherModes
