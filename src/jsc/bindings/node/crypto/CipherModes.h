#pragma once

#include <openssl/cipher.h>
#include <optional>
#include <span>
#include <string_view>

// The ciphers of OpenSSL that BoringSSL has no EVP_CIPHER for, made of the primitives that it does have.
namespace Bun::CipherModes {

struct Name {
    // A literal, so data() ends with a NUL.
    std::string_view name;
    const EVP_CIPHER* cipher;
};
std::span<const Name> names();
const EVP_CIPHER* fromNid(int nid);
// For a cipher without a NID.
const char* customCipherName(const EVP_CIPHER*);

enum class CtsMode : uint8_t { CS1,
    CS2,
    CS3 };
bool isCts(const EVP_CIPHER*);
void setCtsMode(EVP_CIPHER_CTX*, CtsMode);

// Fails after the message, which is too late to authenticate more data.
bool setCcmMessageLength(EVP_CIPHER_CTX*, size_t);

// CCM, CBC-CTS and key wrapping take the whole message at once, instead of EVP_CipherUpdate() and EVP_CipherFinal().
bool takesWholeMessage(const EVP_CIPHER*);
constexpr size_t maxWrapOverhead = 16;
// `out` has room for in.size() bytes, and maxWrapOverhead more for key wrapping. Returns how many were written.
std::optional<size_t> cipherWholeMessage(EVP_CIPHER_CTX*, std::span<uint8_t> out, std::span<const uint8_t> in);

} // namespace Bun::CipherModes
